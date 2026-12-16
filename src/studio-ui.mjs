// Date components must match the same calendar date, never digits inside an ID.
export function libraryFilter(query) {
  const months = 'january february march april may june july august september october november december'.split(' ');
  const words = query.toLowerCase().replace(/[,./-]/g, ' ').split(/\s+/).filter(Boolean);
  const month = months.findIndex(name => words.some(w => w === name || w === name.slice(0, 3)));
  const numbers = words.filter(w => /^\d+$/.test(w));
  const year = numbers.find(w => w.length === 4);
  const parts = numbers.filter(w => w.length <= 2);
  const dateQuery = month >= 0 || (numbers.length >= 2 && parts.length > 0);
  const [mm, dd] = month >= 0 ? [month + 1, parts[0]] : parts;
  const terms = dateQuery ? words.filter(w =>
    w !== year && !parts.includes(w) && w !== months[month] && w !== months[month]?.slice(0, 3)) : words;
  return g => {
    if (dateQuery) {
      const [y, m, d] = (g.date || '').split('-');
      if (!d || (year && y !== year) || (mm && Number(m) !== Number(mm)) || (dd && Number(d) !== Number(dd))) return false;
    }
    const text = [g.teams, g.home, g.away, g.id, g.blackbearId].join(' ').toLowerCase();
    return terms.every(term => text.includes(term) || (term.length === 4 && g.date?.startsWith(term + '-')));
  };
}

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

  .card-inner-table th, .card-inner-table td { padding: 12px 8px; }

  /* Stepper Rail */
  .stepper {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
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
  .match-line { display:flex; gap:16px; align-items:center; }
  .match-art,.game-row video { width:94px; aspect-ratio:16/9; flex:none; border-radius:7px; object-fit:cover; overflow:hidden; }
  .match-art { display:grid; place-items:center; color:#fff; background:linear-gradient(115deg,hsl(var(--away) 54% 34%) 49%,hsl(var(--home) 48% 22%) 50%); }
  .match-art svg { width:88%; opacity:.8; }
  .month-label { margin:0; padding:9px 22px; background:var(--deep); font-size:12px; font-weight:600; color:var(--muted); }
  .new-badge { font-size:11px; font-weight:600; color:var(--ok); background:var(--ok-soft); padding:3px 7px; margin-left:6px; border-radius:6px; }
  .library-tools { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
  #librarySearch { width:clamp(210px,26vw,320px); }
  @media(max-width:600px) {
    .library-tools,#librarySearch { width:100%; }
    .game-row .match-line { gap:10px; flex-wrap:wrap; }
    .match-art,.game-row video { width:68px; }
    .game-row .match-line > div { flex:1; min-width:155px; }
    .game-row .game-progress span { min-width:0; }
  }
  .game-row .match-line strong { font-size:15px; }
  .game-row.featured { position:relative; isolation:isolate; overflow:hidden; }
  .featured .ice { position:absolute; width:400px; height:200px; right:8%; top:-28%; color:var(--accent); opacity:.09; z-index:-1; transform:rotate(-15deg); }
  .featured video { width:138px; aspect-ratio:16/9; border-radius:8px; background:var(--deep); object-fit:cover; }
  .welcome .brand-mark { display:block; margin:0 auto 20px; }
  .welcome .field,.welcome .row-flex { margin:12px 0; }
  @media(max-width:720px){
    .topbar-inner { padding:10px 14px; gap:8px; }
    .topbar-inner > .row-flex { justify-content:space-between; width:100%; gap:4px!important; }
    .brand span { display:none; }
    .nav-right { width:100%; justify-content:space-between; gap:4px; }
    .nav-right button.sm { padding:0 8px; }
    .nav-right .status-meta { padding:0; font-size:10px; }
    #btnRefreshAll span { display:none; }
    .wrap { padding:14px; }
    .grid-2 > *, .grid-3 > * { min-width:0; overflow-wrap:anywhere; }
    .featured .ice,.featured video { display:none; }
    .stepper { grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px; }
    .step-tab { padding:8px 4px; gap:4px; font-size:12px; justify-content:center; }
    .step-num { width:16px; height:16px; }
    .card-inner-table { display:block; overflow-x:auto; }
  }
  .home { max-width: 1020px; margin: 12px auto; }
  .home h1,.welcome h1 { font-size:clamp(24px,3vw,34px); letter-spacing:-.035em; line-height:1.2; }
  .home .section { margin:32px 0; }
  .home .section-head { margin-bottom:10px; flex-wrap:wrap; }
  .eyebrow { color:var(--accent); letter-spacing:.13em; text-transform:uppercase; font-size:11px; font-weight:600; margin-bottom:7px; }
  .game-row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; padding:16px 22px; gap:14px; }
  .game-row + .game-row { border-top:1px solid var(--hairline); }
  .game-row .sub { margin-top:4px; }
  .game-row.featured { margin:22px 0; padding:28px; background:linear-gradient(115deg,var(--accent-soft),transparent),var(--card); border:1px solid var(--accent-border); border-radius:16px; }
  .featured h2 { font-size:22px; }
  .home .more,.home .card,.manual,.manual .row-flex { margin-top:12px; }
  .manual summary,.preferences summary,.health summary { font-weight:500; cursor:pointer; padding:10px 0; }
  .welcome { max-width:560px; padding:clamp(20px,4vw,42px); margin:6vh auto; }
  .welcome progress { display:block; width:100%; height:6px; margin:18px 0 34px; accent-color:var(--accent-solid); }
  .welcome p { line-height:1.6; color:var(--text-2); margin:12px 0 22px; }
  .welcome select { display:block; width:100%; margin:8px 0 18px; }
  .welcome button + button { margin-left:8px; }
  .welcome-foot { margin-top:24px; padding-top:16px; border-top:1px solid var(--hairline); }
  .preferences { margin-bottom:16px; }
  .preferences summary { color:var(--accent); }
  .optional-tools { display:flex; flex-wrap:wrap; gap:16px; margin:0 0 20px; align-items:center; }
  .optional-tools a[aria-current=page] { font-weight:600; text-decoration:underline; }
  @media(max-width:600px) { .game-row,.game-row.featured { padding:16px; } .game-row button { width:100%; } }
  .game-progress { display:flex; gap:5px; margin-top:12px; font-size:12px; color:var(--muted); }
  .game-progress span { padding-top:5px; min-width:76px; border-top:4px solid var(--hairline-strong); }
  .game-progress .complete { color:var(--text-2); border-color:var(--ok); }
  .game-row h2 a, .game-row .game-title { color:inherit; }
  .game-row h2 a:hover, .game-row .game-title:hover { color:var(--accent); text-decoration:underline; }
  .game-entry { margin:24px 0; }
  .game-entry input[type=url], #newGameInput { flex:1; min-width:180px; }
  .game-entry summary { cursor:pointer; margin:10px 0; }
  .source-controls { flex-wrap:wrap; }
  @media(max-width:540px) { .game-entry button { width:100%; } .game-progress span { min-width:68px; } }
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
        <a href="#/setup" class="nav-btn" id="navSetup">Settings</a>
        <a href="/guide/" target="_blank" rel="noopener" class="nav-btn" id="navGuide">Guide</a>
      </nav>
    </div>
    <div class="nav-right">
      <span class="status-meta" id="ssePill"><span class="dot off" id="sseDot"></span> Connecting</span>
      <button type="button" class="sm accent-soft" id="activeJobPill" style="display:none"></button>
      <button type="button" class="sm" id="btnTheme" title="Switch Light / Dark theme"></button>
      <button type="button" class="sm" id="btnRefreshAll" aria-label="Refresh games" title="Refresh games and status">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
        <span>Refresh</span>
      </button>
      <button type="button" class="sm danger-quiet" id="btnShutdown">Close Studio</button>
    </div>
  </div>
</header>

<main class="wrap">
  <div id="updateBanner"></div>
  <div id="globalAlert" role="status" aria-live="polite"></div>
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
  freeGB: BOOT.freeGB,
  downloadsDir: BOOT.downloadsDir || '',
  games: BOOT.games || [],
  library: BOOT.library || {},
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
    gameFormState[id] = { process: {}, upload: {}, uploadHighlights: {}, uploadTarget: 'full' };
  }
  return gameFormState[id];
}

function isHighlightsUploadSelected(id) {
  const form = getGameForm(id);
  const detail = gameDetailsCache[id];
  const hasHl = Boolean(detail?.summary?.files?.highlightsVideo?.exists || detail?.highlightsVideoPath);
  return form.uploadTarget === 'highlights' && (hasHl || parseRoute().target === 'highlights');
}

function currentUploadContext(id) {
  const form = getGameForm(id);
  const isHl = isHighlightsUploadSelected(id);
  return {
    isHl,
    target: isHl ? 'highlights' : 'full',
    up: isHl ? form.uploadHighlights : form.upload,
  };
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
    const up = currentUploadContext(activeGameId).up;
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
    return {
      page: 'game',
      id: decodeURIComponent(parts[1]),
      step: parts[2] || '',
      target: parts[2] === 'upload' && parts[3] === 'highlights' ? 'highlights' : '',
    };
  }
  return { page: 'dashboard' };
}

function goHash(hash) {
  if (window.location.hash === hash) render();
  else window.location.hash = hash;
}

async function apiGet(url, signal) {
  let res;
  try {
    res = await fetch(url, { signal });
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
    const pctStr = j.pct != null && Number.isFinite(Number(j.pct)) ? (' ' + Math.round(j.pct) + '%') : '';
    jobPill.textContent = j.label + pctStr;
    jobPill.onclick = () => {
      if (j.gameId) {
        const stepMap = { download: 'download', analyze: 'process', render: 'process', upload: 'upload', highlights: 'highlights' };
        goHash('#/game/' + encodeURIComponent(j.gameId) + '/' + (stepMap[j.type] || ''));
      } else {
        goHash('#/setup');
      }
    };
  } else if (appState.busy?.kind === 'sync') {
    jobPill.style.display = 'inline-flex';
    jobPill.textContent = appState.busy.label;
    jobPill.onclick = () => goHash('#/');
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

function stepToTab(step) {
  return ['done','analytics','export'].includes(step) ? 'upload' : (step || 'download');
}

function findJobForGame(gameId) {
  if (appState.activeJob && appState.activeJob.gameId === gameId) return appState.activeJob;
  return (appState.recentJobs || []).find((j) => j.gameId === gameId) || null;
}

function findJobForSetup() {
  if (appState.activeJob && (appState.activeJob.type === 'login' || appState.activeJob.type === 'yt-auth')) return appState.activeJob;
  return (appState.recentJobs || []).find((j) => j.type === 'login' || j.type === 'yt-auth') || null;
}

function jobMessage(job) {
  if (job.status === 'failed') {
    const reason = [job.error, ...(job.logs || [])].join(' ');
    if (/ENOSPC|no space left|disk full/i.test(reason)) return 'Your drive is full. Free some space or choose another videos folder in Settings.';
    if (/unauthorized|expired|sign in|login required|HTTP 401/i.test(reason)) return 'Please sign in again in Settings, then retry.';
    if (/network|connection|timed out|ENOTFOUND/i.test(reason)) return 'Check your internet connection and try again.';
    return ({
      download: 'Download failed. Check your BlackBear sign-in and try again.',
      analyze: 'Could not find the periods. Try the audio option under Advanced editing options.',
      render: 'Could not create the video. Check free space, then try again.',
      upload: 'Could not upload. Check your connection or use browser upload.',
    })[job.type] || 'Try again or open Technical details for more information.';
  }
  if (job.status === 'succeeded') return ({
    analyze: 'Ready to review. Check the cuts and goal times before creating your video.',
    render: 'Your video is ready. Watch it below or open your videos folder.',
    upload: 'Your game is on YouTube.',
  })[job.type] || '';
  if (job.type === 'login' && job.status === 'cancelled') return 'Last sign-in cancelled. Any previous session may still work. Try a download or sign in again.';
  if (job.type === 'login' && job.status === 'running' && (!job.allowStdin || job.phase === 'Finishing sign-in')) return 'Saving your BlackBear TV session. Studio will continue automatically.';
  if (job.type === 'login' && job.status === 'running' && job.phase === 'Already signed in') return 'You appear to already be signed in. Click Save session to keep this account, or sign out in the browser to switch accounts.';
  if (job.status === 'cancelled') return 'You can start this step again when you’re ready.';
  if (job.type === 'login' && job.allowStdin) return 'Sign in to BlackBear TV in the browser window. Studio will continue automatically once you’re signed in.';
  if (job.allowStdin) return 'Complete sign-in in the browser window, then save your session.';
  const elapsed = (Date.now() - Date.parse(job.startedAt)) / 1000;
  const estimate = elapsed > 30 && job.pct >= 10 && job.pct < 99 && ['download','render'].includes(job.type)
    ? 'About ' + Math.ceil(elapsed * (100 - job.pct) / job.pct / 60) + ' min left. ' : '';
  return estimate + 'You can close this tab. Studio will keep working.';
}

function renderJobCardHtml(job) {
  if (!job) return '';
  if (job.type === 'login' && job.status === 'cancelled') {
    return '<div class="notice warn">' + esc(jobMessage(job)) + '</div>';
  }
  const isRun = job.status === 'running' || job.status === 'cancelling';
  const pct = job.pct != null && Number.isFinite(Number(job.pct)) ? Math.max(0, Math.min(100, Number(job.pct))) : null;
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
  if (job.status === 'failed') {
    const reason = [job.error, ...(job.logs || [])].join(' ');
    if (/ENOSPC|no space left|disk full|unauthorized|expired|sign in|login required|HTTP 401/i.test(reason)) {
      actions.push('<a class="btn sm" href="#/setup">Open settings</a>');
    } else if (job.type === 'analyze') {
      actions.push('<a class="btn sm" href="#/game/' + encodeURIComponent(job.gameId) + '/process">Edit game</a>');
    }
  }
  if (job.status === 'running' && job.allowStdin && job.phase !== 'Finishing sign-in') {
    const label = job.type === 'login' ? 'Save session' : 'Signed in — save session';
    const cls = job.type === 'login' && job.phase !== 'Already signed in' ? 'sm' : 'sm primary';
    actions.push('<button type="button" data-stdin-btn="1" class="' + cls + '" onclick="sendJobEnter(\\'' + esc(job.id) + '\\')">' + label + '</button>');
  }
  if (isRun) {
    actions.push('<button type="button" class="sm danger-quiet" onclick="cancelJob(\\'' + esc(job.id) + '\\')">Cancel</button>');
  }
  const logsText = [...(job.logs || []), job.error].filter(Boolean).slice(-60).join('\\n');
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
    '<div class="sub" id="jobDetail_' + esc(job.id) + '">' + esc(jobMessage(job)) + '</div>' +
    '<details id="jobDetails_' + esc(job.id) + '" style="margin-top:8px;' + (logsText ? '' : 'display:none') + '"><summary class="sub" style="cursor:pointer">Technical details</summary><pre class="log-box" id="jobLogPre_' + esc(job.id) + '">' + esc(logsText) + '</pre></details>' +
  '</div>';
}

function updateLiveJobDom(job) {
  if (!job) return;
  const route = parseRoute();
  let host = null;
  if (route.page === 'game' && route.id === job.gameId) {
    host = document.getElementById('wizardJobHost');
  } else if ((route.page === 'setup' || route.page === 'dashboard') && (job.type === 'login' || job.type === 'yt-auth')) {
    host = document.getElementById('setupJobHost');
  }
  if (!host) return;

  const existing = document.getElementById('jobBox_' + job.id);
  const stdinBtn = existing?.querySelector('[data-stdin-btn]');
  if (!existing || existing.getAttribute('data-status') !== job.status ||
      (job.type === 'login' && (!job.allowStdin || job.phase === 'Finishing sign-in') && stdinBtn) ||
      (job.type === 'login' && job.phase === 'Already signed in' && stdinBtn && !stdinBtn.classList.contains('primary'))) {
    host.innerHTML = renderJobCardHtml(job);
    const freshPre = document.getElementById('jobLogPre_' + job.id);
    if (freshPre) freshPre.scrollTop = freshPre.scrollHeight;
    return;
  }

  const isRun = job.status === 'running' || job.status === 'cancelling';
  const pct = job.pct != null && Number.isFinite(Number(job.pct)) ? Math.max(0, Math.min(100, Number(job.pct))) : null;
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
    detailEl.textContent = jobMessage(job);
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
    const busy = isStudioBusy() || appState.busy?.kind === 'sync';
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
  welcomeStep = 0;
  welcomeDone = true;
  rememberChoice(welcomeKey, true);
  renderDashboard();
};

window.saveQuickStartTeam = async function() {
  try {
    const sel = document.getElementById('quickStartTeamSel');
    if (!sel?.value) return showGlobalAlert('Choose a team or skip setup.', 'warn');
    await apiPost('/api/setup/env', { teamName: sel.value });
    welcomeStep = appState.setup?.blackbearLogin?.ok ? 3 : 2;
    await fetchState();
    showGlobalAlert('Team saved', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startQuickBbLogin = async function() {
  try {
    const d = await apiPost('/api/setup/login', {});
    if (d.job) {
      acceptJob(d.job);
      pendingLogin = d.job.id;
    }
    updateTopBar();
    renderDashboard();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

// EventSource reconnects with a snapshot, but it doesn't replay individual job events.
// Run exactly the same transition when a snapshot or a status check recovers a finish.
const finishedIds = new Set(appState.recentJobs.map(job => job.id));
const previousChapters = new Map();
const previousHighlightsChapters = new Map();
let stateVersion = 0;
let awaitingSnapshot = false;
let checkingJob = false;

function acceptJob(job) {
  if (!job || finishedIds.has(job.id)) return;
  if (appState.activeJob?.id === job.id) return;
  stateVersion++;
  appState.activeJob = job;
}

function finishJob(finished) {
  if (finishedIds.has(finished.id)) return;
  finishedIds.add(finished.id);
  stateVersion++;
  if (appState.activeJob?.id === finished.id) {
    appState.activeJob = null;
    if (appState.busy?.kind === 'job') appState.busy = { busy: false, kind: null, label: 'Ready' };
  }
  appState.recentJobs = [finished, ...appState.recentJobs.filter(j => j.id !== finished.id)].slice(0, 10);
  const route = parseRoute();
  const id = finished.gameId;
  if (id) {
    if (finished.type === 'analyze' || finished.type === 'render') {
      const old = gameDetailsCache[id]?.chaptersText;
      if (typeof old === 'string') previousChapters.set(id, old);
      else if (finished.status === 'succeeded' && !previousChapters.has(id)) previousChapters.set(id, null);
    }
    if (finished.type === 'highlights') {
      const oldHl = gameDetailsCache[id]?.highlightsChaptersText;
      if (typeof oldHl === 'string') previousHighlightsChapters.set(id, oldHl);
      else if (finished.status === 'succeeded' && !previousHighlightsChapters.has(id)) previousHighlightsChapters.set(id, null);
    }
    delete gameDetailsCache[id];
  }
  if (finished.type === 'login' && welcomeStep === 2) {
    pendingLogin = null;
    if (finished.status === 'succeeded') welcomeStep = 3;
  }
  if (finished.status === 'succeeded') {
    const here = route.page === 'game' && route.id === id;
    if (here) {
      const step = route.step || activeStepTab;
      const base = '#/game/' + encodeURIComponent(id);
      if (finished.type === 'download' && step === 'download') goHash(base + '/process');
      if (finished.type === 'render' && step === 'process') goHash(base + '/upload');
    }
    const message = { login: 'BlackBear session saved.', download: 'Download complete.', analyze: 'Ready to review your edits.', upload: 'Upload complete.', render: 'Your video is ready to share.', highlights: 'Your highlight reel is ready.' }[finished.type];
    showGlobalAlert(here ? '' : message || 'Task complete.', 'ok');
  } else if (finished.status === 'failed') showGlobalAlert(jobMessage(finished), 'err');
  else if (finished.status === 'cancelled') showGlobalAlert(finished.label + ' cancelled', 'warn');
}

function clearGameViews() {
  currentLoad?.controller?.abort();
  currentLoad = null;
  activeGameId = null;
  previousChapters.clear();
  previousHighlightsChapters.clear();
  Object.keys(gameDetailsCache).forEach(k => delete gameDetailsCache[k]);
  Object.keys(gameFormState).forEach(k => delete gameFormState[k]);
}

function applyState(data, force = false) {
  if (data.snapshotId < appState.snapshotId) {
    if (force) render();
    return;
  }
  if (appState.busy?.kind !== data.busy?.kind || appState.library?.leagueAt !== data.library?.leagueAt || appState.library?.blackbearAt !== data.library?.blackbearAt) force = true;
  if (data.downloadsDir && data.downloadsDir !== appState.downloadsDir) {
    clearGameViews();
    force = true;
  }
  if (data.siteUrl && data.siteUrl !== appState.siteUrl) {
    Object.keys(gameDetailsCache).forEach(k => delete gameDetailsCache[k]);
    force = true;
  }
  const wasBusy = isStudioBusy();
  const oldJob = appState.activeJob?.id;
  const missed = (data.recentJobs || []).filter(job => !finishedIds.has(job.id)).reverse();
  for (const job of missed) finishJob(job);
  appState = Object.assign({}, appState, data);
  const refreshPage = awaitingSnapshot && parseRoute().page !== 'game';
  awaitingSnapshot = false;
  if (force || refreshPage || missed.length || wasBusy !== isStudioBusy() || oldJob !== appState.activeJob?.id) render();
  else {
    updateTopBar();
    renderUpdateBanner();
  }
}

async function fetchState(signal) {
  // Job events are independent of snapshots. Re-read across a job transition.
  for (;;) {
    const version = stateVersion;
    const data = await apiGet('/api/state', signal);
    if (version === stateVersion) return applyState(data, true);
  }
}

async function checkJob() {
  const id = appState.activeJob?.id;
  if (!id || checkingJob) return;
  checkingJob = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const status = await apiGet('/api/jobs/status', controller.signal);
    if (appState.activeJob?.id === id && status.id !== id) await fetchState(controller.signal);
  } catch {
    // A temporary disconnection is retried on the next tick.
  } finally {
    clearTimeout(timer);
    checkingJob = false;
  }
}

async function fetchGameDetail(id, signal) {
  const d = await apiGet('/api/games/' + encodeURIComponent(id), signal);
  if (!d?.summary || signal?.aborted) throw new Error('Game details did not load.');
  if (previousChapters.has(id)) {
    if (previousChapters.get(id) !== d.chaptersText && gameFormState[id]?.upload) {
      delete gameFormState[id].upload.chaptersText;
    }
    previousChapters.delete(id);
  }
  if (previousHighlightsChapters.has(id)) {
    if (previousHighlightsChapters.get(id) !== d.highlightsChaptersText && gameFormState[id]?.uploadHighlights) {
      delete gameFormState[id].uploadHighlights.chaptersText;
    }
    previousHighlightsChapters.delete(id);
  }
  gameDetailsCache[id] = d;
  return d;
}

window.startQuickDownload = async function(target, headed = false, prepare = true) {
  try {
    showGlobalAlert('');
    const d = await apiPost('/api/games/download', { ...editingPreferences(readChoice('foundry-edit')), target, headed, prepare });
    acceptJob(d.job);
    updateTopBar();
    if (gameLink.trim() === target) gameLink = '';
    const done = appState.recentJobs.some(job => job.id === d.job?.id && job.status === 'succeeded');
    goHash('#/game/' + encodeURIComponent(d.watchId) + (done ? '/process' : '/download'));
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.refreshGames = async function(automatic = false) {
  try {
    if (!automatic) showGlobalAlert('');
    const result = await apiPost('/api/refresh-games', { automatic });
    if (result.skipped) return;
    await fetchState();
    if (!automatic) {
      if (result.leagueOk && result.blackbearOk) {
        showGlobalAlert('Games refreshed.', 'ok');
      } else if (result.blackbearOk) {
        showGlobalAlert('Games refreshed from BlackBear TV (league schedule unavailable).', 'ok');
      } else {
        showGlobalAlert('League games refreshed, but BlackBear TV couldn’t sync: ' + result.blackbearError, 'warn');
      }
    }
  } catch (err) {
    showGlobalAlert(automatic ? 'Showing saved games. ' + err.message : err.message, automatic ? 'warn' : 'err');
  }
};

window.syncBlackBearGames = async function(automatic = false) {
  try {
    if (!automatic) showGlobalAlert('');
    const result = await apiPost('/api/sync-blackbear', { automatic });
    if (result.skipped) return;
    await fetchState();
    if (!automatic) showGlobalAlert('BlackBear TV found ' + result.count + ' games across both rinks. Saved games and duplicates are hidden.', 'ok');
  } catch (err) {
    showGlobalAlert(automatic ? 'Showing saved listings. ' + err.message : err.message, automatic ? 'warn' : 'err');
  }
};

window.refreshSiteGames = async function() {
  try {
    const result = await apiPost('/api/refresh-site-games', {});
    if (!result.ok) throw new Error('League games unavailable. Try Refresh games.');
    await fetchState();
    showGlobalAlert('Game list refreshed', 'ok');
  } catch (err) {
    showGlobalAlert('Refresh failed: ' + err.message, 'err');
  }
};

let pendingLogin = BOOT.activeJob?.type === 'login' ? BOOT.activeJob.id : null;
let welcomeStep = pendingLogin && !BOOT.games?.length ? 2 : 0;
let gameLink = '';
const manualOptions = { prepare: true, headed: false, expanded: false };
let showAllGames = false;
let showAllLocal = false;
let libraryQuery = '';
let checkOnOpen = true;
const welcomeKey = 'foundry-welcome-v1';
let welcomeDone = Boolean(readChoice(welcomeKey));

function rememberChoice(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function readChoice(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function welcomePage(team) {
  const stage = welcomeStep;
  const busy = isStudioBusy() ? 'disabled' : '';
  const options = appState.teams.map(t => '<option ' + (team === t ? 'selected' : '') + '>' + esc(t) + '</option>').join('');
  let body;
  if (stage === 1) {
    body = '<h1>Set your team</h1><p>We’ll put your team’s games first. You can change teams in Settings.</p>' +
      '<label class="field">Your team<select id="quickStartTeamSel"><option value="">Choose a team</option>' + options + '</select></label>' +
      '<button class="primary" onclick="saveQuickStartTeam()">Continue</button>';
  } else if (stage === 2) {
    body = '<h1>Connect BlackBear TV</h1><p>Sign in to BlackBear TV in the window that opens. Studio will save your session and continue automatically.</p>' +
      '<div id="setupJobHost">' + renderJobCardHtml(findJobForSetup()) + '</div>' +
      '<button class="primary" onclick="startQuickBbLogin()" ' + busy + '>Sign in to BlackBear TV</button>' +
      '<button onclick="welcomeStep=3;renderDashboard()" ' + busy + '>Do this later</button>';
  } else {
    body = '<h1>Where should we save your games?</h1><p>Choose a folder with room for both the original and the edited video. Changing folders won’t move older games.</p>' +
      '<label for="setupVideosDir">Videos folder</label><div class="row-flex"><input id="setupVideosDir" style="flex:1;min-width:0" value="' + esc(appState.downloadsDir) + '">' +
      '<button id="pickVideosFolderBtn" onclick="pickVideosFolder()" ' + (busy || appState.busy?.kind === 'sync' || pickingVideosFolder ? 'disabled' : '') + '>' + (pickingVideosFolder ? 'Opening…' : 'Browse…') + '</button></div>' +
      '<p>' + (appState.freeGB == null ? '' : appState.freeGB + ' GB free on the current drive') + '</p>' +
      '<button class="primary" onclick="finishWelcome()" ' + busy + '>Show my games</button>';
  }
  return '<section class="card welcome"><div class="row-flex" style="justify-content:space-between"><strong>Welcome to Foundry</strong><span class="sub">Step ' + stage + ' of 3</span></div>' +
    '<progress max="3" value="' + stage + '"></progress>' + body +
    '<div class="welcome-foot"><button class="sm" onclick="dismissQuickStart()">Skip setup</button></div></section>';
}

window.finishWelcome = async function() {
  try {
    const videosDir = document.getElementById('setupVideosDir').value.trim();
    if (videosDir !== appState.downloadsDir) await apiPost('/api/setup/env', { videosDir });
    welcomeDone = true;
    rememberChoice(welcomeKey, true);
    welcomeStep = 0;
    await fetchState();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

function matchupArt(game) {
  const hue = name => (appState.teams.indexOf(name) + 1) * 137 % 360;
  return '<span aria-hidden="true" class="match-art" style="--away:' + hue(game.away) + ';--home:' + hue(game.home) + '">' + rinkArt + '</span>';
}

function groupedGames(list, row) {
  const groups = new Map();
  for (const game of list) {
    const key = /^[0-9]{4}-[0-9]{2}-/.test(game.date) ? game.date.slice(0, 7) : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(game);
  }
  return [...groups.keys()].sort().reverse().map(key => {
    const label = key ? new Date(key + '-01T12:00:00').toLocaleDateString('en-US', { month:'long', year:'numeric' }) : 'Date unknown';
    return '<h3 class="month-label">' + esc(label) + '</h3>' + groups.get(key).map(row).join('');
  }).join('');
}

const rinkArt = '<svg aria-hidden="true" class="ice" viewBox="0 0 400 200" stroke="currentColor" fill="none" stroke-width="3"><rect x="3" y="3" width="394" height="194" rx="55"/><path d="M130 4V196M270 4V196M200 4V196"/><circle cx="200" cy="100" r="32"/><circle cx="73" cy="56" r="28"/><circle cx="73" cy="144" r="28"/><circle cx="327" cy="56" r="28"/><circle cx="327" cy="144" r="28"/></svg>';

let searchTimer;
window.searchLibrary = function(value) {
  libraryQuery = value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderDashboard, 140);
};

function renderDashboard() {
  releaseThumbnails();
  const view = document.getElementById('mainView');
  const team = appState.setup?.envFile?.teamName || '';
  const signedIn = appState.setup?.blackbearLogin?.ok;
  if (welcomeStep === 2 && pendingLogin && appState.recentJobs?.some(job =>
    job.id === pendingLogin && job.status === 'succeeded')) {
    welcomeStep = 3;
    pendingLogin = null;
  }
  const games = appState.games || [];
  if (welcomeStep || (!welcomeDone && !games.length && (!team || !signedIn))) {
    welcomeStep ||= !team ? 1 : 2;
    view.innerHTML = welcomePage(team);
    return;
  }
  const dateLabel = text => {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text)) return text;
    return new Date(text + 'T12:00:00').toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' });
  };
  const oldSearch = document.getElementById('librarySearch');
  const focused = oldSearch && document.activeElement === oldSearch;
  const selection = focused ? oldSearch.selectionStart : null;
  const searching = Boolean(libraryQuery.trim());
  const matches = (${libraryFilter.toString()})(libraryQuery);
  const mine = g => Boolean(team && [g.away, g.home].includes(team));
  const busy = isStudioBusy() ? 'disabled' : '';
  const byTeam = (a, b) => Number(mine(b)) - Number(mine(a));
  const local = games.filter(matches).sort((a, b) => Number(a.steps.upload) - Number(b.steps.upload) ||
    byTeam(a, b) || String(b.date || '').localeCompare(a.date || ''));
  const all = appState.availableFromSite.filter(matches).sort((a, b) => String(b.date || '').localeCompare(a.date || ''));
  const available = team && !showAllGames ? all.filter(mine) : all;
  const syncBusy = appState.busy?.kind === 'sync';
  const active = appState.activeJob;
  const featured = local.find(g => g.id === active?.gameId) || local
    .filter(g => !g.steps.upload)
    .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))[0];
  function localRow(g, hero) {
    const stage = g.steps;
    const tracking = active?.gameId === g.id;
    const progress = [['Downloaded', stage.download], ['Edited', stage.render], ['Uploaded', stage.upload]]
      .map(([label, done]) => '<span class="' + (done ? 'complete' : '') + '" aria-label="' + label + (done ? ' complete' : ' pending') + '">' + (done ? '✓ ' : '') + label + '</span>').join('');
    const tab = tracking && active.type === 'download' ? 'download' : stage.render || stage.upload ? 'upload' : stage.download ? 'process' : 'download';
    const action = tracking ? 'View progress' : stage.upload ? 'View game' : stage.render ? 'Share video' :
      stage.analyze && stage.download ? 'Review edits' : stage.download ? 'Find periods' : 'Download';
    const status = tracking ? active.label : stage.upload ? 'Shared' : stage.render ? 'Video ready' :
      stage.analyze && stage.download ? 'Ready to review' : stage.download ? 'Downloaded' : 'Waiting for video';
    const thumbnail = !tracking && (stage.download || stage.render) && (g.files.edited.size || g.files.raw.size)
      ? '<video muted playsinline aria-hidden="true" preload="none" onerror="this.hidden=true" data-thumb="/api/games/' + encodeURIComponent(g.id) + '/video?kind=' + (stage.render ? 'edited' : 'raw') + '#t=12"></video>' : '';
    return '<div class="game-row' + (hero ? ' featured' : '') + '">' + (hero ? rinkArt : '') +
      '<div class="match-line">' + thumbnail + '<div>' +
      (hero ? '<div class="eyebrow">' + (tracking ? 'In progress' : 'Continue where you left off') + '</div>' : '') +
      '<h2><a href="#/game/' + encodeURIComponent(g.id) + '/download">' + esc(g.teams) + '</a></h2><div class="sub">' + esc([dateLabel(g.date), status, g.counts?.planGoals ? g.counts.planGoals + ' goals' : ''].filter(Boolean).join(' · ')) + '</div><div class="game-progress">' + progress + '</div></div></div>' +
      (stage.upload && !tracking && g.youtubeUrl ? '<a class="btn sm" href="' + esc(g.youtubeUrl) + '" target="_blank" rel="noopener noreferrer">Watch on YouTube ↗</a>' : '') +
      '<a class="btn ' + (hero ? 'primary' : 'sm') + '" href="#/game/' + encodeURIComponent(g.id) + '/' + tab + '">' + action + ICONS.arrowRight + '</a></div>';
  }
  const rows = groupedGames(team || showAllGames || searching ? available : available.slice(0, 5), g =>
    '<div class="game-row"><div class="match-line">' + matchupArt(g) +
    '<div><a class="game-title" href="#/game/' + encodeURIComponent(g.blackbearId) + '/download"><strong>' + esc(g.away) + ' vs. ' + esc(g.home) + '</strong></a>' + (g.isNew ? '<span class="new-badge">New</span>' : '') + '<div class="sub">' +
    esc(dateLabel(g.date)) + (mine(g) ? ' · Your team' : '') + '</div></div></div>' +
    '<button class="sm" data-watch="' + esc(g.watchUrl) + '" onclick="startQuickDownload(this.dataset.watch)" ' + busy + '>' +
    ICONS.download + 'Download &amp; prepare</button></div>');
  const lastSync = appState.library?.blackbearAt;
  const lastUpdated = Math.max(lastSync || 0, appState.library?.leagueAt || 0);
  const syncLabel = lastUpdated ? ' · Updated ' + new Date(lastUpdated).toLocaleString('en-US', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : '';
  view.innerHTML = '<section class="home"><div class="section-head"><div><div class="eyebrow">Game library</div><h1>' + esc(team || 'My games') +
    '</h1></div><div class="library-tools"><input id="librarySearch" type="search" aria-label="Search by team, date or game ID" placeholder="Search by team, date or game ID" value="' + esc(libraryQuery) + '" oninput="searchLibrary(this.value)">' +
    '<button class="sm" onclick="openAppFolder()">Open videos folder</button></div></div>' +
    (appState.library?.warning ? '<div class="notice warn">' + esc(appState.library.warning) + '</div>' : '') +
    (appState.siteGamesError && appState.library?.leagueAt ? '<div class="notice warn">League schedule offline. Showing the last saved list.</div>' : '') +
    (!signedIn ? '<div class="notice warn">Sign in to BlackBear TV to download games. <button class="sm" onclick="startBbLogin(true)" ' + busy + '>Sign in</button></div>' : '') +
    (featured ? localRow(featured,true) : '') +
    '<form class="game-entry" onsubmit="submitGame(event)">' +
      '<div class="row-flex"><input required id="newGameInput" aria-label="BlackBear TV link or game ID" placeholder="Paste a BlackBear TV game link or ID" value="' + esc(gameLink) + '" oninput="gameLink=this.value">' +
      '<button class="primary" ' + busy + '>Add game</button></div>' +
      '<details class="sub" ontoggle="manualOptions.expanded=this.open"><summary>Download options</summary><div class="row-flex"><label class="chk"><input type="checkbox" id="prepareGame" onchange="manualOptions.prepare=this.checked"> Find periods and goals after download</label>' +
      '<label class="chk"><input type="checkbox" id="chkNewHeaded" onchange="manualOptions.headed=this.checked"> Show browser during download</label></div></details></form>' +
    '<section class="section"><div class="section-head"><h2>Available games</h2><div class="row-flex source-controls">' +
      '<button class="sm" onclick="refreshGames()" ' + (syncBusy ? 'disabled' : busy) + '>' + (syncBusy ? 'Refreshing…' : 'Refresh games') + '</button></div></div>' +
    '<div class="section-head"><span class="sub">' + esc(team && !showAllGames ? team : 'All teams') + ' · ' + available.length + ' available' + esc(syncLabel) + '</span>' +
      (team || (!searching && all.length > 5) ? '<button class="sm" onclick="showAllGames=!showAllGames;renderDashboard()">' + (showAllGames ? (team ? 'Show my team' : 'Show fewer') : 'Show all games') + '</button>' : '') + '</div>' +
    (rows ? '<div class="card card-flush">' + rows + '</div>' : '<p>' + (searching ? 'No available games match this search.' : appState.siteGamesError && !all.length ? 'No saved games found. Click Refresh games or paste a link above.' : 'No new games here. Try Refresh games or paste a link above.') + '</p>') +
    '</section>' +
    (local.length ? '<section id="myGames"><h2>My games</h2><div class="card card-flush">' + groupedGames(local.slice(0,showAllLocal || searching ? local.length : 5),g=>localRow(g,false)) + '</div>' +
      (!searching && local.length > 5 ? '<button class="sm more" onclick="showAllLocal=!showAllLocal;renderDashboard()">' + (showAllLocal ? 'Show fewer' : 'View all saved games') + '</button>' : '') + '</section>' : '') + '</section>';
  document.getElementById('prepareGame').checked = manualOptions.prepare;
  document.getElementById('chkNewHeaded').checked = manualOptions.headed;
  if (manualOptions.expanded) document.querySelector('.game-entry details').open = true;
  if (focused) {
    const field = document.getElementById('librarySearch');
    field.focus({ preventScroll:true });
    field.setSelectionRange(selection, selection);
  }
  loadThumbnails();
  if (checkOnOpen && signedIn && !isStudioBusy()) {
    checkOnOpen = false;
    if (!lastSync || Date.now() - lastSync > 6 * 3600000) window.refreshGames(true);
  }
}

let thumbObserver;
let thumbnails = [];
function loadThumbnails() {
  thumbObserver?.disconnect();
  const load = video => { video.src = video.dataset.thumb; video.preload = 'metadata'; };
  const videos = document.querySelectorAll('video[data-thumb]');
  thumbnails = videos;
  if (typeof IntersectionObserver !== 'function') return videos.forEach(load);
  thumbObserver = new IntersectionObserver((entries, observer) => {
    if (observer !== thumbObserver) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbObserver.unobserve(entry.target);
      load(entry.target);
    }
  });
  videos.forEach(video => thumbObserver.observe(video));
}

window.submitGame = function(event) {
  event.preventDefault();
  startQuickDownload(document.getElementById('newGameInput').value.trim(), document.getElementById('chkNewHeaded').checked, document.getElementById('prepareGame').checked);
};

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
      '<h3>Download game</h3>' +
      '<div class="sub" style="margin-bottom:16px">Save the original video from BlackBear TV to your videos folder.</div>' +
      '<div class="row-flex" style="margin-bottom:16px">' +
        '<input id="dlUrlInput" type="text" value="' + esc(meta.watchUrl || ('https://blackbearsports.tv/watch/' + id)) + '" style="flex:1;min-width:260px" />' +
        '<label class="chk"><input type="checkbox" id="chkDlHeaded" /> Show browser</label>' +
        '<button type="button" class="' + (g.files.raw.exists ? '' : 'primary') + '" onclick="runDownloadStep(\\'' + esc(id) + '\\')" ' + (busy || detail.hasReviewDraft ? 'disabled' : '') + '>' + ICONS.download + '<span>' + (g.files.raw.exists ? 'Re-download raw video' : 'Start download') + '</span></button>' +
      '</div>' +
      (detail.hasReviewDraft ? '<p class="notice">Save or discard your draft in Edit game before downloading again.</p>' : '') +
      '<div class="grid-3">' +
        '<div class="stat-box"><div class="stat-k">Raw video</div><div class="stat-v">' + (g.files.raw.exists ? (g.files.raw.sizeMb + ' MB') : 'Not downloaded') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Game metadata</div><div class="stat-v">' + (g.files.meta ? esc(g.date || 'Detected') : 'Pending') + '</div><div class="sub" style="margin-top:4px">' + esc(meta.location || '—') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Scorecard goals</div><div class="stat-v">' + ((meta.scoringSummary || []).length || 0) + '</div></div>' +
      '</div>' +
      (summaryRows ? '<details style="margin-top:16px"><summary class="sub" style="cursor:pointer">Official scoring summary</summary><table class="card-inner-table" style="margin-top:8px"><thead><tr><th>#</th><th>Period</th><th>Team</th><th>Scorer</th></tr></thead><tbody>' + summaryRows + '</tbody></table></details>' : '') +
      '<div class="row-flex" style="justify-content:flex-end;margin-top:20px">' +
        (g.files.raw.exists ? '<a class="btn primary" href="#/game/' + encodeURIComponent(id) + '/process"><span>Next: Edit game</span>' + ICONS.arrowRight + '</a>' : '') +
      '</div>' +
    '</div>';
  }

  if (step === 'process') {
    const pendingGoals = (plan?.goals || []).filter(goal => goal.reviewed === false).length;
    const formProc = getGameForm(id).process;
    const prefs = editingPreferences(readChoice('foundry-edit'));
    const transitionVal = formProc.transitionSec ?? plan?.transitionSec ?? prefs.transitionSec ?? 1;
    const endBlurVal = formProc.endBlurSec ?? plan?.endBlurSec ?? prefs.endBlurSec ?? 1.5;
    const postGameVal = formProc.postGameSec ?? prefs.postGameSec ?? 60;
    const chapLeadVal = formProc.chapterLeadSec ?? plan?.chapterLeadSec ?? prefs.chapterLeadSec ?? 5;
    const forceFallbackChecked = Boolean(formProc.forceFallback);
    const upscaleVal = formProc.upscale ?? plan?.upscale ?? prefs.upscale ?? '';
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
        '<h3>' + (plan ? 'Periods and goals' : 'Find periods and goals') + '</h3>' +
        (plan ? '' : '<p class="sub">Studio finds the breaks and marks likely goals. You can adjust them before making the final video.</p>') +
        '<details class="preferences"><summary>Advanced editing options</summary>' +
        '<div class="grid-2">' +
          '<div class="field"><label for="procTransition">Crossfade (sec)</label><input id="procTransition" type="number" step="0.5" min="0" value="' + esc(transitionVal) + '" /></div>' +
          '<div class="field"><label for="procEndBlur">End blur (sec)</label><input id="procEndBlur" type="number" step="0.5" min="0" value="' + esc(endBlurVal) + '" /></div>' +
          '<div class="field"><label for="procPostGame">Handshake trim (sec)</label><input id="procPostGame" type="number" step="5" min="0" value="' + esc(postGameVal) + '" /></div>' +
          '<div class="field"><label for="procChapLead">Chapter lead (sec)</label><input id="procChapLead" type="number" step="1" min="0" value="' + esc(chapLeadVal) + '" /></div>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<label class="chk"><input type="checkbox" id="chkForceFallback"' + (forceFallbackChecked ? ' checked' : '') + ' /> No visible scoreboard? Use audio and optional AI</label>' +
        '</div><label class="chk"><input id="rememberEdit" type="checkbox" ' + (readChoice('foundry-edit') ? 'checked' : '') + '> Remember timing and resolution for future games</label></details>' +
        '<div class="row-flex">' +
          '<button type="button" class="' + (plan ? '' : 'primary') + '" onclick="runAnalyzeStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || busy || detail.hasReviewDraft ? 'disabled' : '') + '>' + (plan ? 'Re-analyze video' : 'Analyze video') + '</button>' +
        '</div>' +
        renderPlanTimelineStrip(plan) +
        (segRows
          ? '<table class="card-inner-table" style="margin-top:12px"><thead><tr><th>Segment</th><th>Start</th><th>End</th><th>Length</th></tr></thead><tbody>' + segRows + '</tbody></table>'
          : '<div class="notice" style="margin-top:16px;margin-bottom:0">Start analysis to see the timeline here.</div>') +
      '</div>' +
      '<div class="card">' +
        '<h3>Review your edits</h3>' +
        (detail.staleDraft ? '<div class="notice warn">The recording or edit plan changed. Studio skipped the old draft. Saving new edits will replace it.</div>' : '') +
        (detail.hasReviewDraft ? '<div class="notice">Draft saved. Resume your review and save or discard it before creating a video.</div>' :
          '<div class="sub" style="margin-bottom:16px">' + (pendingGoals ? pendingGoals + (pendingGoals === 1 ? ' goal needs review. ' : ' goals need review. ') : '') + 'Check period boundaries and preview goals. The original video stays intact.</div>') +
        '<div style="margin-bottom:16px">' +
          (g.files.raw.exists && plan && !busy
            ? '<a class="btn primary" href="/game/' + encodeURIComponent(id) + '/review-cuts">' + ICONS.sliders + '<span>' + (detail.hasReviewDraft ? 'Resume review' : 'Review cuts and goals') + '</span>' + ICONS.arrowRight + '</a>'
            : '<button disabled>Review cuts and goals</button>') +
        '</div>' +
        '<div class="field"><label for="selUpscale">Video resolution</label><select id="selUpscale">' + upscaleOpts + '</select></div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<span class="meta-line">' + (g.files.edited.exists ? ('Edited ready · ' + g.files.edited.sizeMb + ' MB') : 'Waiting for final video') + '</span>' +
          '<button type="button" class="accent-soft" onclick="runRenderStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || !plan || busy || detail.hasReviewDraft ? 'disabled' : '') + '>' + (g.files.edited.exists ? 'Create video again' : 'Create final video') + '</button>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:flex-end">' +
          (g.files.edited.exists ? '<a class="btn primary sm" href="#/game/' + encodeURIComponent(id) + '/upload"><span>Next: Share</span>' + ICONS.arrowRight + '</a>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'upload') {
    const formState = getGameForm(id);
    const hasHlVid = Boolean(g.files.highlightsVideo?.exists);
    const isHl = formState.uploadTarget === 'highlights' && (hasHlVid || parseRoute().target === 'highlights');
    const vidKind = isHl ? (hasHlVid ? 'highlights' : '') : (g.files.edited.exists ? 'edited' : g.files.raw.exists ? 'raw' : '');
    const ytAuthOk = Boolean(appState.setup?.youtubeClient?.ok && appState.setup?.youtubeToken?.ok);
    const chaps = isHl ? (detail.highlightsChapters || []) : (detail.chapters || []);
    const chapButtons = chaps.map((c) =>
      '<button type="button" class="chap-chip" onclick="seekPreviewPlayer(\\'' + esc(c.time) + '\\')"><span class="chap-ts">' + esc(c.time) + '</span><span>' + esc(c.label) + '</span></button>'
    ).join('');
    const formUp = isHl ? formState.uploadHighlights : formState.upload;
    const uploadMode = formUp.mode || (ytAuthOk ? 'api' : 'manual');
    const savedUp = (isHl ? detail.highlightsUploadSettings : detail.uploadSettings) || {};
    const titleVal = formUp.title ?? (savedUp.title || (isHl ? detail.suggestedHighlightsTitle : detail.suggestedTitle) || '');
    const privacyVal = formUp.privacy ?? savedUp.privacy ?? 'unlisted';
    const extraDescVal = formUp.extraDescription ?? savedUp.extraDescription ?? '';
    const chaptersVal = formUp.chaptersText ?? (isHl ? detail.highlightsChaptersText : detail.chaptersText) ?? '';
    const savedYtUrl = isHl ? (detail.highlightsYoutubeUrl || g.highlightsYoutubeUrl || '') : (g.youtubeUrl || '');
    const manualUrlVal = formUp.manualUrl ?? savedYtUrl;
    const relVideoFile = isHl
      ? (detail.highlightsVideoPath || (hasHlVid ? id + '.highlights.mp4' : ''))
      : (detail.uploadVideoPath || (vidKind ? id + (vidKind === 'edited' ? '.edited.mp4' : '.mp4') : ''));
    const privacyOpts = [
      { value: 'unlisted', label: 'unlisted (recommended for review)' },
      { value: 'public', label: 'public' },
      { value: 'private', label: 'private' },
    ].map((o) => '<option value="' + o.value + '"' + (o.value === privacyVal ? ' selected' : '') + '>' + o.label + '</option>').join('');

    const targetSwitcherHtml = (hasHlVid || isHl)
      ? '<div class="seg-tabs" style="margin-bottom:14px">' +
          '<button type="button" class="seg-tab' + (!isHl ? ' active' : '') + '" onclick="setUploadTarget(\\'' + esc(id) + '\\', \\'full\\')">Full game' + (g.files.edited.exists ? ' (' + esc(g.files.edited.sizeMb) + ' MB)' : '') + '</button>' +
          '<button type="button" class="seg-tab' + (isHl ? ' active' : '') + '" onclick="setUploadTarget(\\'' + esc(id) + '\\', \\'highlights\\')">Highlight reel' + (hasHlVid ? ' (' + esc(g.files.highlightsVideo.sizeMb) + ' MB)' : '') + '</button>' +
        '</div>'
      : '';

    const modeSwitcherHtml =
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:14px">' +
        '<h3 style="margin:0">' + (isHl ? 'Upload Highlights to YouTube' : 'Upload to YouTube') + '</h3>' +
        '<div class="seg-tabs">' +
          '<button type="button" class="seg-tab' + (uploadMode === 'manual' ? ' active' : '') + '" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'manual\\')">Upload in browser</button>' +
          '<button type="button" class="seg-tab' + (uploadMode === 'api' ? ' active' : '') + '" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'api\\')">API upload</button>' +
        '</div>' +
      '</div>';

    const savedUrlBannerHtml = savedYtUrl
      ? '<div class="notice ok" style="display:flex;justify-content:space-between;align-items:center;gap:12px">' +
          '<span>' + (isHl ? 'Highlights YouTube URL saved: ' : 'YouTube URL saved: ') + '<a href="' + esc(savedYtUrl) + '" target="_blank" rel="noopener">' + esc(savedYtUrl) + '</a></span>' +
          '<button type="button" class="sm" onclick="clearManualYoutubeUrl(\\'' + esc(id) + '\\')">Clear</button>' +
        '</div>'
      : '';

    const manualBoxHtml =
      '<div class="manual-box">' +
        '<div class="manual-step">' +
          '<div class="manual-step-head"><span class="manual-step-num">1</span><span>Open YouTube &amp; select your video file</span></div>' +
          '<div class="sub">' + (relVideoFile ? ('File: <code>' + esc(relVideoFile) + '</code>') : (isHl ? 'Render the highlight reel first.' : 'Render or download the game video first.')) + '</div>' +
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
          '<div class="sub">' + (isHl ? 'YouTube Studio shows the <code>youtu.be/...</code> video link as soon as uploading starts. Paste it here to save your highlight reel link alongside this game.' : 'YouTube Studio shows the <code>youtu.be/...</code> video link as soon as uploading starts. Paste it here so Goal Analytics links straight to each goal.') + '</div>' +
          '<div class="row-flex" style="gap:8px">' +
            '<input id="ytManualUrl" type="text" value="' + esc(manualUrlVal) + '" placeholder="https://youtu.be/... or https://www.youtube.com/watch?v=..." style="flex:1;min-width:220px" />' +
            '<button type="button" class="primary sm" onclick="saveManualYoutubeUrl(\\'' + esc(id) + '\\')">Save URL</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const apiControlsHtml =
      (!ytAuthOk
        ? '<div class="notice warn" style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span>YouTube OAuth not authorized — <a href="#/setup">connect in Settings</a> or upload in browser without setup.</span><button type="button" class="sm" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'manual\\')">Use browser upload</button></div>'
        : '') +
      '<div class="row-flex" style="justify-content:space-between">' +
        '<button type="button" onclick="saveChaptersOnly(\\'' + esc(id) + '\\')">Save chapters</button>' +
        '<button type="button" class="primary" onclick="runUploadStep(\\'' + esc(id) + '\\')" ' + (!vidKind || !ytAuthOk || busy ? 'disabled' : '') + '>' + (savedYtUrl ? 'Upload new copy' : (isHl ? 'Upload highlights to YouTube' : 'Upload to YouTube')) + '</button>' +
      '</div>';

    const readyBannerHtml = isHl && hasHlVid
      ? '<div class="notice ok row-flex" style="justify-content:space-between"><strong>Your highlight reel is ready</strong><button class="sm" onclick="openAppFolder()">Open videos folder</button></div>'
      : (!isHl && vidKind === 'edited')
        ? '<div class="notice ok row-flex" style="justify-content:space-between"><strong>Your game is ready</strong><button class="sm" onclick="openAppFolder()">Open videos folder</button></div>'
        : '';

    const previewSrc = vidKind
      ? '/api/games/' + encodeURIComponent(id) + '/video?kind=' + vidKind + (isHl && g.files.highlightsVideo?.mtimeMs ? ('&t=' + encodeURIComponent(String(g.files.highlightsVideo.mtimeMs))) : '')
      : '';

    return readyBannerHtml +
      '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>Video preview (' + (vidKind === 'highlights' ? 'highlights' : vidKind === 'edited' ? 'edited' : vidKind === 'raw' ? 'raw' : 'missing') + ')</h3>' +
        (vidKind
          ? '<video class="preview" id="uploadPreviewVid" controls preload="metadata" src="' + previewSrc + '"></video>' +
            (chapButtons ? '<div class="sub" style="margin-top:12px">Click a chapter timestamp to seek</div><div class="chap-list">' + chapButtons + '</div>' : '')
          : '<div class="notice warn">' + (isHl ? 'No highlight reel rendered yet — open Highlights Studio to render it first.' : 'No video file found on disk — complete Step 1 or Step 2 first') + '</div>') +
      '</div>' +
      '<div class="card">' +
        targetSwitcherHtml +
        modeSwitcherHtml +
        savedUrlBannerHtml +
        '<div class="field"><label for="ytTitle">YouTube title</label><input id="ytTitle" type="text" value="' + esc(titleVal) + '" /></div>' +
        '<div class="field"><label for="ytPrivacy">Privacy</label><select id="ytPrivacy">' + privacyOpts + '</select></div>' +
        '<div class="field"><label for="ytExtraDesc">Description note (above chapters)</label><input id="ytExtraDesc" type="text" value="' + esc(extraDescVal) + '" placeholder="Optional note above timestamps" /></div>' +
        '<div class="field"><label for="ytChaptersText">YouTube chapters</label><textarea id="ytChaptersText" rows="7">' + esc(chaptersVal) + '</textarea></div>' +
        (uploadMode === 'manual' ? manualBoxHtml : apiControlsHtml) +
        '<div class="row-flex" style="justify-content:flex-end;margin-top:20px;padding-top:16px;border-top:1px solid var(--hairline)">' +
          '<a class="btn sm ' + (g.youtubeUrl ? 'primary' : '') + '" href="#/game/' + encodeURIComponent(id) + '/analytics"><span>Explore goal analytics</span>' + ICONS.arrowRight + '</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'highlights') {
    const canOpenHighlights = Boolean(plan && (g.files.raw.exists || g.files.edited.exists));
    const hl = detail.highlights;
    const momentsList = Array.isArray(hl?.moments) ? hl.moments : [];
    const includedMoments = momentsList.filter((m) => m.included !== false).length;
    const scriptSegs = Array.isArray(hl?.script?.segments) ? hl.script.segments.length : 0;
    const hlVid = g.files.highlightsVideo;
    const isRenderingHl = appState.activeJob?.type === 'highlights' && appState.activeJob?.gameId === id;
    return '<div class="card">' +
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:8px">' +
        '<h3 style="margin:0">Highlight Reel &amp; AI Commentary</h3>' +
        '<span class="badge warn">Experimental</span>' +
      '</div>' +
      '<div class="sub" style="margin-bottom:16px">Build a highlight reel from goals and interesting plays (saves, shots, penalties, hits) with two-person AI commentary and goal horns for your team.</div>' +
      '<div class="grid-4" style="margin-bottom:20px">' +
        '<div class="stat-box"><div class="stat-k">Plan goals</div><div class="stat-v">' + g.counts.planGoals + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Highlight moments</div><div class="stat-v">' + (hl ? (includedMoments + ' / ' + momentsList.length) : g.counts.planGoals) + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Script segments</div><div class="stat-v">' + scriptSegs + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Highlight video</div><div class="stat-v" style="font-size:15px">' + (hlVid?.exists ? (hlVid.sizeMb + ' MB') : 'Not rendered') + '</div></div>' +
      '</div>' +
      (!canOpenHighlights ? '<div class="notice warn">Download the video and run Analyze in Step 2 before opening Highlights Studio</div>' : '') +
      '<div class="row-flex" style="gap:12px">' +
        '<a class="btn primary" href="/game/' + encodeURIComponent(id) + '/highlights/" style="' + (canOpenHighlights ? '' : 'pointer-events:none;opacity:0.45') + '"><span>Open Highlights Studio</span>' + ICONS.arrowRight + '</a>' +
        (hlVid?.exists ? '<button type="button" class="sm" onclick="revealHighlightsVideo(\\'' + esc(id) + '\\')">' + ICONS.folder + '<span>Show in folder</span></button>' : '') +
        (hlVid?.exists ? '<a class="btn sm" href="#/game/' + encodeURIComponent(id) + '/upload/highlights"><span>Share on YouTube</span>' + ICONS.arrowRight + '</a>' : '') +
        (g.highlightsYoutubeUrl ? '<a class="btn sm" href="' + esc(g.highlightsYoutubeUrl) + '" target="_blank" rel="noopener noreferrer">Watch Highlights on YouTube ↗</a>' : '') +
      '</div>' +
      (isRenderingHl
        ? '<div class="notice" style="margin-top:16px">Rendering highlight video...</div>'
        : hlVid?.exists
          ? '<div style="margin-top:16px"><video class="preview" controls preload="metadata" src="/api/games/' + encodeURIComponent(id) + '/video?kind=highlights&t=' + encodeURIComponent(String(hlVid.mtimeMs || 0)) + '"></video></div>'
          : '') +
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
        '<a class="btn sm" href="#/game/' + encodeURIComponent(id) + '/export" style="margin-left:auto"><span>Export game data</span>' + ICONS.arrowRight + '</a>' +
      '</div>' +
    '</div>';
  }

  // Optional analytics export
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
    '<h3>Export game data</h3>' +
    '<div class="sub" style="margin-bottom:16px">Validates against <code>analytics-v1.schema.json</code> and writes <code>&lt;num&gt;-&lt;slug&gt;.json</code> for the league repository</div>' +
    matchNotice +
    (!g.files.analyticsJson ? '<div class="notice warn">No <code>' + esc(id) + '.analytics.json</code> found — tag shot pins in <a href="#/game/' + encodeURIComponent(id) + '/analytics">Goal analytics</a> first</div>' : '') +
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
    (v1Rows ? '<h3 style="margin-top:24px">Saved exports</h3><table class="card-inner-table"><thead><tr><th>File</th><th>Submitted by</th><th>Goals</th><th></th></tr></thead><tbody>' + v1Rows + '</tbody></table>' : '') +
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
    acceptJob(d.job);
    updateTopBar();
    updateLiveJobDom(d.job);
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

function editingPreferences(proc) {
  const prefs = {};
  for (const key of ['transitionSec', 'endBlurSec', 'postGameSec', 'chapterLeadSec', 'upscale']) {
    const value = proc?.[key];
    if ((typeof value === 'string' && value.trim()) || Number.isFinite(value)) prefs[key] = value;
  }
  return prefs;
}

function rememberEditing(proc) {
  const prefs = editingPreferences(proc);
  const box = document.getElementById('rememberEdit');
  if (box) rememberChoice('foundry-edit', box.checked ? prefs : null);
  return prefs;
}

window.runAnalyzeStep = async function(id) {
  try {
    showGlobalAlert('');
    if (gameDetailsCache[id]?.plan && !confirm('Find periods and goals again? This may replace your saved cuts and goal times.')) return;
    const proc = getGameForm(id).process;
    proc.transitionSec = document.getElementById('procTransition').value;
    proc.endBlurSec = document.getElementById('procEndBlur').value;
    proc.postGameSec = document.getElementById('procPostGame').value;
    proc.chapterLeadSec = document.getElementById('procChapLead').value;
    proc.forceFallback = document.getElementById('chkForceFallback').checked;
    proc.upscale = document.getElementById('selUpscale').value;
    const prefs = rememberEditing(proc);
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/analyze', {
      ...prefs,
      forceFallback: proc.forceFallback,
    });
    acceptJob(d.job);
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
    proc.postGameSec = document.getElementById('procPostGame').value;
    const prefs = rememberEditing(proc);
    delete prefs.postGameSec; // Applies only when detecting the final period.
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/render', prefs);
    delete getGameForm(id).upload.chaptersText;
    if (d.plan && gameDetailsCache[id]) {
      gameDetailsCache[id].plan = d.plan;
    }
    acceptJob(d.job);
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
  currentUploadContext(id).up.mode = mode === 'manual' ? 'manual' : 'api';
  render();
};

window.setUploadTarget = function(id, target) {
  snapshotCurrentStepForm();
  getGameForm(id).uploadTarget = target === 'highlights' ? 'highlights' : 'full';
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
  const { isHl } = currentUploadContext(id);
  const filePath = isHl ? (detail?.highlightsVideoPath || '') : (detail?.uploadVideoPath || '');
  if (!filePath) {
    showGlobalAlert('No video file path available on disk', 'err');
    return;
  }
  copyTextToClipboard(filePath, btn);
};

window.revealUploadVideo = async function(id) {
  try {
    showGlobalAlert('');
    const { isHl } = currentUploadContext(id);
    const result = await apiPost('/api/games/' + encodeURIComponent(id) + '/reveal-video', isHl ? { target: 'highlights' } : {});
    if (result.fallbackFile) showGlobalAlert('If Explorer did not highlight the video, look for ' + result.fallbackFile + '.', 'warn');
  } catch (err) {
    showGlobalAlert('Could not open folder: ' + err.message, 'err');
  }
};

window.saveManualYoutubeUrl = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    const { isHl, up } = currentUploadContext(id);
    const rawUrl = String(document.getElementById('ytManualUrl')?.value ?? up.manualUrl ?? '').trim();
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/youtube-url', {
      youtubeUrl: rawUrl,
      title: String(document.getElementById('ytTitle')?.value ?? up.title ?? '').trim(),
      privacy: document.getElementById('ytPrivacy')?.value ?? up.privacy ?? 'unlisted',
      extraDescription: String(document.getElementById('ytExtraDesc')?.value ?? up.extraDescription ?? '').trim(),
      chaptersText: document.getElementById('ytChaptersText')?.value ?? up.chaptersText ?? '',
      ...(isHl ? { target: 'highlights' } : {}),
    });
    const savedUrl = isHl ? (d.highlightsYoutubeUrl || rawUrl) : (d.youtubeUrl || rawUrl);
    up.manualUrl = savedUrl;
    delete gameDetailsCache[id];
    await fetchState();
    showGlobalAlert('Saved ' + (isHl ? 'Highlights ' : '') + 'YouTube URL: ' + savedUrl, 'ok');
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.clearManualYoutubeUrl = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    const { isHl } = currentUploadContext(id);
    await apiPost('/api/games/' + encodeURIComponent(id) + '/youtube-url', {
      clear: true,
      ...(isHl ? { target: 'highlights' } : {}),
    });
    if (isHl && gameFormState[id]?.uploadHighlights) {
      gameFormState[id].uploadHighlights.manualUrl = '';
    } else if (!isHl && gameFormState[id]?.upload) {
      gameFormState[id].upload.manualUrl = '';
    }
    delete gameDetailsCache[id];
    await fetchState();
    showGlobalAlert('Cleared saved ' + (isHl ? 'Highlights ' : '') + 'YouTube URL', 'ok');
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.saveChaptersOnly = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    const { isHl, up } = currentUploadContext(id);
    const text = document.getElementById('ytChaptersText').value;
    const title = String(document.getElementById('ytTitle')?.value ?? up.title ?? '').trim();
    const privacy = document.getElementById('ytPrivacy')?.value ?? up.privacy ?? 'unlisted';
    const extraDescription = String(document.getElementById('ytExtraDesc')?.value ?? up.extraDescription ?? '').trim();
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/chapters', {
      chaptersText: text,
      title,
      privacy,
      extraDescription,
      ...(isHl ? { target: 'highlights' } : {}),
    });
    up.chaptersText = text;
    if (gameDetailsCache[id]) {
      if (isHl) {
        gameDetailsCache[id].highlightsChaptersText = text;
        gameDetailsCache[id].highlightsChapters = d.chapters || [];
        if (d.highlightsUploadSettings) gameDetailsCache[id].highlightsUploadSettings = d.highlightsUploadSettings;
      } else {
        gameDetailsCache[id].chaptersText = text;
        gameDetailsCache[id].chapters = d.chapters || [];
        if (d.uploadSettings) gameDetailsCache[id].uploadSettings = d.uploadSettings;
      }
    }
    showGlobalAlert('Saved upload draft and ' + id + (isHl ? '.highlights.chapters.txt' : '.chapters.txt'), 'ok');
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runUploadStep = async function(id) {
  try {
    showGlobalAlert('');
    const { isHl, up } = currentUploadContext(id);
    up.title = document.getElementById('ytTitle').value;
    up.privacy = document.getElementById('ytPrivacy').value;
    up.extraDescription = document.getElementById('ytExtraDesc').value;
    up.chaptersText = document.getElementById('ytChaptersText').value;
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/upload', {
      title: up.title.trim(),
      privacy: up.privacy,
      extraDescription: up.extraDescription.trim(),
      chaptersText: up.chaptersText,
      ...(isHl ? { target: 'highlights' } : {}),
    });
    if (gameDetailsCache[id]) {
      if (isHl) {
        if (d.highlightsUploadSettings) gameDetailsCache[id].highlightsUploadSettings = d.highlightsUploadSettings;
        if (typeof d.highlightsChaptersText === 'string') gameDetailsCache[id].highlightsChaptersText = d.highlightsChaptersText;
        if (Array.isArray(d.highlightsChapters)) gameDetailsCache[id].highlightsChapters = d.highlightsChapters;
      } else {
        if (d.uploadSettings) gameDetailsCache[id].uploadSettings = d.uploadSettings;
        if (typeof d.chaptersText === 'string') gameDetailsCache[id].chaptersText = d.chaptersText;
        if (Array.isArray(d.chapters)) gameDetailsCache[id].chapters = d.chapters;
      }
    }
    acceptJob(d.job);
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.revealHighlightsVideo = async function(id) {
  try {
    await apiPost('/api/games/' + encodeURIComponent(id) + '/highlights/reveal', {});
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

let currentLoad;
window.retryGame = function() {
  delete gameDetailsCache[parseRoute().id];
  render();
};

// Opening a library title must not depend on another network request.
// Only later steps need the complete plan, chapters and upload settings.
function libraryDownload(id) {
  const saved = appState.games.find(g => g.id === id);
  if (saved) return { summary: saved, meta: saved, hasReviewDraft: saved.hasReviewDraft };
  const listing = appState.availableFromSite.find(g => String(g.blackbearId) === id);
  if (!listing) return null;
  return {
    summary: {
      id, teams: listing.away + ' vs ' + listing.home, date: listing.date,
      leagueGameNum: listing.num, season: listing.season,
      files: { raw: { exists: false } }, steps: {},
    },
    meta: { watchUrl: listing.watchUrl },
  };
}

async function renderGameWizard(id, step) {
  const view = document.getElementById('mainView');
  const retry = '<button type="button" class="sm" onclick="retryGame()">Reload game</button>';
  const load = {};
  currentLoad = load;
  let detail = (step === 'download' && libraryDownload(id)) || gameDetailsCache[id];
  if (!detail) {
    activeGameId = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      load.controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => load.controller?.abort(), 5000);
      view.innerHTML = '<div class="card row-flex" role="status">' +
        (attempt ? 'Still loading. Trying again…' : 'Loading game…') + retry + '</div>';
      try {
        detail = await fetchGameDetail(id, load.controller?.signal);
        break;
      } catch {
        if (load !== currentLoad) return;
      } finally { clearTimeout(timer); }
    }
  }
  if (load !== currentLoad) return;
  try {
    if (!detail) throw new Error('No game data');
    displayGame(id, step, detail, view);
  } catch (err) {
    console.warn('Game view failed', err);
    view.innerHTML = '<div class="notice err">Could not load this game. ' + retry + ' <a href="#/">All games</a></div>';
  }
}

function displayGame(id, step, detail, view) {
  const g = detail.summary;
  const activeStep = ['download', 'process', 'upload', 'highlights', 'analytics', 'export'].includes(step) ? step : stepToTab(g.nextStep);
  activeGameId = id;
  activeStepTab = activeStep;
  const stepDefs = [
    { key: 'download', n: 1, label: 'Download', done: g.steps.download },
    { key: 'process', n: 2, label: 'Edit game', done: g.steps.render },
    { key: 'upload', n: 3, label: 'Share', done: g.steps.upload },
  ];

  const stepperHtml = '<div class="stepper">' + stepDefs.map((s) =>
    '<a class="step-tab' + (s.key === activeStep ? ' active' : '') + (s.done ? ' done' : '') + '" href="#/game/' + encodeURIComponent(id) + '/' + s.key + '">' +
      '<span class="step-num">' + (s.done ? ICONS.check : s.n) + '</span>' +
      '<span>' + esc(s.label) + '</span>' +
    '</a>'
  ).join('') + '</div>';

  const lastJob = findJobForGame(id);
  const jobHtml = lastJob?.status === 'succeeded' ? '' : renderJobCardHtml(lastJob);

  view.innerHTML = '<div class="row-flex" style="justify-content:space-between;margin-bottom:16px">' +
      '<div class="row-flex" style="gap:16px">' +
        '<a class="btn sm" href="#/">' + ICONS.arrowLeft + '<span>All games</span></a>' +
        '<div><h1 style="font-size:20px">' + esc(g.teams) + '</h1><div class="meta-line">' + esc(g.date || '') + '</div></div>' +
      '</div>' +
      (g.leagueGameNum ? '<span class="meta-line">League #' + g.leagueGameNum + (g.season ? ' · S' + g.season : '') + '</span>' : '') +
    '</div>' +
    stepperHtml +
    '<div class="optional-tools sub">Optional <a href="#/game/' + encodeURIComponent(id) + '/highlights" ' + (activeStep === 'highlights' ? 'aria-current="page"' : '') + '>Highlights (Experimental)</a>' +
    '<a href="#/game/' + encodeURIComponent(id) + '/analytics" ' + (activeStep === 'analytics' ? 'aria-current="page"' : '') + '>Goal analytics</a>' +
    (['analytics','export'].includes(activeStep) ? '<a href="#/game/' + encodeURIComponent(id) + '/export" ' + (activeStep === 'export' ? 'aria-current="page"' : '') + '>Export game data</a>' : '') + '</div>' +
    '<div id="wizardJobHost">' + jobHtml + '</div>' +
    renderGameStepBody(detail, activeStep);
}

function renderSetup(preserveEdits = false) {
  // Background sync can finish while Settings is open. Preserve in-progress
  // fields in the DOM only, including focus and selection, without persisting credentials.
  const view = document.getElementById('mainView');
  const previous = preserveEdits && document.getElementById('setupTeamSel')
    ? Array.from(view.querySelectorAll('input[id]:not([type=file]),select[id]')) : [];
  const focused = document.activeElement;
  const expanded = previous.filter(field => field.closest('details')?.open).map(field => field.id);
  const s = appState.setup || {};
  const deps = s.dependencies || {};
  const hints = s.installHints || {};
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
  const ytReady = s.youtubeClient?.ok;
  const ytSaved = ytReady && s.youtubeToken?.ok;
  const appVer = appState.appVersion || s.appVersion || '0.3.1';
  const modeLabel = (appState.packaged || s.packaged) ? 'Windows Desktop App' : 'Local Studio';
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
    '<div class="section-head"><h1>Settings</h1><span class="sub">Team, storage and connected accounts</span></div>' +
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
          (uInfo.available && uInfo.canAutoInstall ? ('<button type="button" class="sm primary" onclick="installAppUpdate()" ' + (busy || appState.busy?.kind === 'sync' ? 'disabled' : '') + '>Install v' + esc(uInfo.latestVersion) + '</button>') : '') +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>General preferences</h3>' +
        '<div class="field"><label for="setupTeamSel">Your team</label><select id="setupTeamSel">' + teamOpts + '</select></div>' +
        '<details class="preferences"><summary>Advanced settings</summary><div class="field"><label for="setupSiteUrl">League website</label><input id="setupSiteUrl" type="text" value="' + esc(s.envFile?.siteUrl || appState.siteUrl || '') + '" placeholder="https://foundry-league-jsa.pages.dev/" /></div></details>' +
        '<div class="field"><label for="setupVideosDir">Videos folder</label>' +
          '<div class="row-flex" style="gap:8px">' +
            '<input id="setupVideosDir" type="text" value="' + esc(configuredVideosDir) + '" placeholder="' + esc(defaultVideosPlaceholder) + '" style="flex:1" />' +
            '<button type="button" id="pickVideosFolderBtn" class="sm" onclick="pickVideosFolder()" ' + ((busy || appState.busy?.kind === 'sync' || pickingVideosFolder) ? 'disabled' : '') + '>' + (pickingVideosFolder ? 'Opening…' : 'Browse…') + '</button>' +
            '<button type="button" class="sm" onclick="resetVideosFolderInput()" ' + (busy ? 'disabled' : '') + '>Reset</button>' +
          '</div>' +
          '<div class="sub" style="margin-top:6px">Where downloaded, edited, and exported game videos are stored. Leave blank for the default folder. Existing files are not moved automatically.</div>' +
        '</div>' +
        '<button type="button" class="primary" onclick="saveSetupEnv()" ' + (busy ? 'disabled' : '') + '>Save changes</button>' +
      '</div>' +
      '<div class="card">' +
        '<h3>Connected accounts</h3>' +
        '<div class="row-flex" style="justify-content:space-between;margin-bottom:16px">' +
          '<div class="row-flex" style="gap:8px"><span style="font-weight:500">BlackBear TV</span><span class="status-inline"><span class="dot ' + (s.blackbearLogin?.ok ? '' : 'off') + '"></span>' + (s.blackbearLogin?.ok ? 'Browser profile saved' : 'No saved profile') + '</span></div>' +
          '<button type="button" class="sm" onclick="startBbLogin()" ' + (busy ? 'disabled' : '') + '>' + (s.blackbearLogin?.ok ? 'Sign in again' : 'Open BlackBear login') + '</button>' +
        '</div>' +
      '<h3 style="margin-top:24px">YouTube OAuth (optional)</h3>' +
      '<p class="sub">Only needed to upload directly from Studio. Manual uploads need no setup. <a href="/guide/#youtube-oauth" target="_blank" rel="noopener">How to set up a YouTube app</a></p>' +
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:12px">' +
        '<span>1. Google OAuth client JSON (Desktop app)</span>' +
        '<input hidden id="ytClientFile" type="file" accept=".json,application/json" onchange="installYtClient(this)" />' +
        '<button type="button" class="sm" onclick="document.getElementById(&quot;ytClientFile&quot;).click()" ' + (busy ? 'disabled' : '') + '>' + (ytReady ? 'Replace JSON' : 'Choose JSON file') + '</button>' +
      '</div>' +
      '<div class="row-flex" style="justify-content:space-between">' +
        '<span>2. YouTube account · ' + (ytSaved ? 'Authorization saved' : ytReady ? 'Ready to authorize' : 'Choose a file first') + '</span>' +
        '<button id="ytAuthBtn" type="button" class="sm" onclick="startYtAuth()" ' + (!ytReady || busy ? 'disabled' : '') + '>' + (ytSaved ? 'Reauthorize YouTube' : 'Authorize YouTube') + '</button>' +
      '</div>' +
      '</div>' +
    '</div>' +
    '<div class="card">' +
      '<details' + (aiConfiguredCount > 0 ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;font-size:14px;font-weight:600;color:var(--text)">AI settings (optional)</summary>' +
        '<div class="sub" style="margin:8px 0 12px">Manual Goal Validator and Cut Review work completely offline without AI keys</div>' +
        '<table class="card-inner-table"><thead><tr><th>Provider</th><th>State</th><th>New API key</th></tr></thead><tbody>' + aiRows + '</tbody></table>' +
        '<div class="row-flex" style="justify-content:flex-end;margin-top:16px"><button type="button" class="primary" onclick="saveSetupAi()">Save AI keys</button></div>' +
      '</details>' +
    '</div>' +
    '<div class="card">' +
      '<details class="health"><summary>System health · ' + (Object.values(deps).every(d => d.ok) ? 'All tools ready' : 'Check installation') + '</summary>' +
      '<table class="card-inner-table"><thead><tr><th>Tool</th><th>Status</th><th>Path or install command</th></tr></thead><tbody>' + depRows + '</tbody></table></details>' +
    '</div>';
  for (const old of previous) {
    const field = document.getElementById(old.id);
    if (!field) continue;
    if (expanded.includes(old.id)) field.closest('details').open = true;
    if (old.type === 'checkbox') {
      if (old.checked !== old.defaultChecked) field.checked = old.checked;
    } else {
      const initial = old.tagName === 'SELECT'
        ? Array.from(old.options).find(option => option.defaultSelected)?.value : old.defaultValue;
      if (old.value !== initial) field.value = old.value;
    }
    if (old === focused) {
      field.focus({ preventScroll: true });
      if (old.selectionStart != null) field.setSelectionRange(old.selectionStart, old.selectionEnd);
    }
  }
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
      b.disabled = isStudioBusy() || appState.busy?.kind === 'sync';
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
    const folder = document.getElementById('setupVideosDir');
    await apiPost('/api/setup/env', {
      teamName: document.getElementById('setupTeamSel').value,
      siteUrl: document.getElementById('setupSiteUrl').value.trim(),
      videosDir: folder.value.trim() === folder.defaultValue ? undefined : folder.value.trim(),
    });
    await fetchState();
    renderSetup();
    showGlobalAlert('Settings saved', 'ok');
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
    for (const key of Object.keys(updates)) {
      const field = document.getElementById('aiKey_' + key);
      if (field && field.value.trim() === updates[key].apiKey) field.value = '';
    }
    await fetchState();
    showGlobalAlert('AI settings saved', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.installYtClient = async function(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 65536) return showGlobalAlert('Choose a Google Desktop OAuth JSON file under 64 KB.', 'err');
  let clientJson;
  try {
    clientJson = JSON.parse(await file.text());
  } catch {
    return showGlobalAlert('Could not read the file. Choose a Google Desktop OAuth JSON file.', 'err');
  }
  try {
    await apiPost('/api/setup/youtube-client', { clientJson });
    await fetchState();
    if (parseRoute().page === 'setup') renderSetup(true);
    showGlobalAlert('OAuth client saved. Authorize YouTube next.', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startBbLogin = async function(openSettings = false) {
  try {
    const d = await apiPost('/api/setup/login', {});
    acceptJob(d.job);
    updateTopBar();
    if (openSettings) goHash('#/setup');
    else render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startYtAuth = async function() {
  try {
    const d = await apiPost('/api/setup/yt-auth', {});
    acceptJob(d.job);
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

function releaseThumbnails() {
  clearTimeout(searchTimer);
  thumbObserver?.disconnect();
  thumbObserver = null;
  thumbnails.forEach(video => {
    if (!video.hasAttribute('src')) return;
    video.removeAttribute('src');
    video.load();
  });
  thumbnails = [];
}

function render() {
  releaseThumbnails();
  currentLoad?.controller?.abort();
  currentLoad = null;
  snapshotCurrentStepForm();
  updateTopBar();
  renderUpdateBanner();
  const route = parseRoute();
  if (route.page === 'setup') {
    activeGameId = null;
    renderSetup(true);
  } else if (route.page === 'game') {
    if (route.target === 'highlights') getGameForm(route.id).uploadTarget = 'highlights';
    return renderGameWizard(route.id, route.step);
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
      applyState(JSON.parse(e.data));
    } catch (err) { console.warn('Could not apply Studio state', err); }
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
  es.addEventListener('review-changed', (event) => {
    const { id, hasReviewDraft, saved } = JSON.parse(event.data);
    const game = appState.games.find(g => g.id === id);
    if (game) game.hasReviewDraft = hasReviewDraft;
    if (saved && gameDetailsCache[id]) previousChapters.set(id, gameDetailsCache[id].chaptersText);
    delete gameDetailsCache[id];
    const route = parseRoute();
    if (route.page === 'game' && route.id === id) render();
    else if (saved && route.page === 'dashboard') fetchState().catch(() => {});
  });
  es.addEventListener('job-started', (e) => {
    try {
      acceptJob(JSON.parse(e.data));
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
      const job = JSON.parse(e.data);
      if (finishedIds.has(job.id)) return;
      finishJob(job);
      awaitingSnapshot = true;
      await render();
    } catch (err) { console.warn('Could not update the job view', err); }
  });
}

document.getElementById('btnRefreshAll').addEventListener('click', () => {
  clearGameViews();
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
window.addEventListener('focus', checkJob);
window.addEventListener('pageshow', checkJob);
if (typeof setInterval === 'function') setInterval(checkJob, 3000);
connectSse();
render();
</script>
</body>
</html>`;
}
