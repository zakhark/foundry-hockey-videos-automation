import { mapRawTimeToEdited, mapEditedTimeToRaw } from './analytics.mjs';
import { personalities, autoSyncEnabled } from './highlight-production.mjs';
import { MOMENT_TYPES, MOMENT_TYPE_LABELS, TTS_VOICE_PRESETS } from './highlights.mjs';

export function buildHighlightsHtml({
  id,
  summary = {},
  meta = {},
  plan = {},
  boxscore = null,
  project = {},
  videoKind = 'raw',
  hasHighlightsVideo = false,
  highlightsVideoSizeMb = 0,
  highlightsChaptersText = '',
  shorts = [],
  studioToken = '',
  aiConfigured = false,
  geminiTtsConfigured = false,
  designedVoices = null,
  teamName = '',
  teams = [],
} = {}) {
  const rosterPlayers = [];
  const seenPlayers = new Set();
  for (const side of ['away', 'home']) {
    const teamLabel = boxscore?.[side]?.teamName || (side === 'away' ? project.awayTeam : project.homeTeam) || '';
    for (const p of [...(boxscore?.[side]?.skaters || []), ...(boxscore?.[side]?.goalies || [])]) {
      const name = String(p?.name || '').trim();
      if (!name) continue;
      const key = `${teamLabel}|${name.toLowerCase()}`;
      if (seenPlayers.has(key)) continue;
      seenPlayers.add(key);
      rosterPlayers.push({ name, jersey: String(p?.jersey || '').trim(), team: teamLabel });
    }
  }

  const boot = {
    id: String(id || ''),
    studioToken: String(studioToken || ''),
    teams: Array.isArray(teams) ? teams : [],
    teamName: String(teamName || ''),
    aiConfigured: Boolean(aiConfigured),
    geminiTtsConfigured: Boolean(geminiTtsConfigured),
    designedVoices: designedVoices || { playByPlay: null, color: null },
    personalities,
    transitionSec: Number(plan?.transitionSec) || 0,
    videoKind: videoKind || 'raw',
    videoUrl: `/api/games/${encodeURIComponent(id)}/video?kind=${encodeURIComponent(videoKind || 'raw')}`,
    highlightsVideoUrl: `/api/games/${encodeURIComponent(id)}/video?kind=highlights`,
    hasHighlightsVideo: Boolean(hasHighlightsVideo),
    highlightsVideoSizeMb: Number(highlightsVideoSizeMb) || 0,
    highlightsChaptersText: String(highlightsChaptersText || ''),
    shorts: Array.isArray(shorts) ? shorts : [],
    duration: Number(plan?.duration) || 3600,
    segments: Array.isArray(plan?.segments) ? plan.segments : [],
    summary,
    meta: meta || {},
    project,
    rosterPlayers,
    momentTypes: MOMENT_TYPES,
    momentTypeLabels: MOMENT_TYPE_LABELS,
    voicePresets: TTS_VOICE_PRESETS,
  };

  const safeBoot = JSON.stringify(boot).replace(/</g, '\\u003c');
  const titleTeams = project?.teams || summary?.teams || `Game ${id}`;
  const titleDate = project?.date || summary?.date || '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Highlights Studio · ${escapeHtml(titleTeams)}</title>
<style>
  :root {
    color-scheme: dark;
    --font: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    --mono: ui-monospace, Consolas, monospace;
    --deep: #0f0f10;
    --bg: #141415;
    --card: #19191b;
    --raised: #232325;
    --raised-hover: #2c2c2f;
    --hairline: rgba(237, 237, 237, 0.09);
    --hairline-strong: rgba(237, 237, 237, 0.18);
    --text: #ededed;
    --text-2: #a1a1a6;
    --muted: #85858b;
    --accent: #60a5fa;
    --accent-solid: #2563eb;
    --accent-soft: rgba(96, 165, 250, 0.14);
    --ok: #4cc38a;
    --ok-soft: rgba(76, 195, 138, 0.14);
    --warn: #e5a93c;
    --warn-soft: rgba(229, 169, 60, 0.14);
    --err: #e5484d;
    --err-soft: rgba(229, 72, 77, 0.14);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.45;
  }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .sub { color: var(--text-2); font-size: 12px; }
  header.topbar {
    position: sticky;
    top: 0;
    z-index: 30;
    background: rgba(15, 15, 16, 0.92);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--hairline);
    padding: 12px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .brand-left { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .badge-exp {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    background: var(--warn-soft);
    color: var(--warn);
    border: 1px solid rgba(229, 169, 60, 0.35);
  }
  button[hidden] { display: none; }
  .btn, button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 13px;
    border-radius: 8px;
    border: 1px solid var(--hairline-strong);
    background: var(--raised);
    color: var(--text);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.14s ease, border-color 0.14s ease;
  }
  .btn:hover, button:hover:not(:disabled) { background: var(--raised-hover); text-decoration: none; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary, .btn.primary {
    background: #ededed;
    color: #141415;
    border-color: transparent;
  }
  button.primary:hover:not(:disabled), .btn.primary:hover { background: #ffffff; }
  button.accent {
    background: var(--accent-solid);
    color: #ffffff;
    border-color: transparent;
  }
  button.accent:hover:not(:disabled) { background: #1d4ed8; }
  button.sm { height: 28px; padding: 0 10px; font-size: 12px; border-radius: 6px; }
  button.danger { color: var(--err); border-color: rgba(229, 72, 77, 0.35); }
  main.shell {
    max-width: 1480px;
    margin: 0 auto;
    padding: 18px 20px 40px;
    display: grid;
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    gap: 18px;
    align-items: start;
  }
  @media (max-width: 1080px) { main.shell { grid-template-columns: 1fr; } }
  .card {
    background: var(--card);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    padding: 16px;
  }
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 680px) { .grid-2, .grid-3 { grid-template-columns: 1fr; } }
  label.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-2); }
  input[type="text"], input[type="number"], select, textarea {
    width: 100%;
    background: var(--deep);
    color: var(--text);
    border: 1px solid var(--hairline-strong);
    border-radius: 7px;
    padding: 7px 10px;
    font-family: inherit;
    font-size: 13px;
  }
  textarea { resize: vertical; min-height: 64px; }
  video.player {
    width: 100%;
    border-radius: 10px;
    background: #000;
    max-height: 440px;
    display: block;
  }
  .strip-wrap {
    position: relative;
    height: 30px;
    background: var(--deep);
    border: 1px solid var(--hairline-strong);
    border-radius: 7px;
    overflow: hidden;
    cursor: pointer;
    user-select: none;
  }
  .strip-seg {
    position: absolute;
    top: 3px;
    bottom: 3px;
    background: rgba(96, 165, 250, 0.16);
    border: 1px solid rgba(96, 165, 250, 0.35);
    border-radius: 4px;
    font-size: 10px;
    color: var(--accent);
    display: flex;
    align-items: center;
    padding-left: 5px;
    pointer-events: none;
  }
  .strip-marker {
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 4px;
    border-radius: 2px;
    transform: translateX(-2px);
    cursor: pointer;
  }
  .strip-marker.goal { background: var(--accent); }
  .strip-marker.manual { background: var(--ok); }
  .strip-playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: #fff;
    pointer-events: none;
  }
  .moment-list { display: flex; flex-direction: column; gap: 8px; max-height: 460px; overflow-y: auto; padding-right: 2px; }
  .moment-item {
    border: 1px solid var(--hairline);
    background: var(--deep);
    border-radius: 9px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .moment-item.excluded { opacity: 0.52; }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .pill.manual { background: var(--ok-soft); color: var(--ok); }
  .pill.siren { background: var(--warn-soft); color: var(--warn); }
  .tabs { display: inline-flex; gap: 4px; padding: 4px; background: var(--deep); border: 1px solid var(--hairline); border-radius: 9px; }
  .tab-btn { height: 30px; padding: 0 12px; border-radius: 6px; border: none; background: transparent; color: var(--text-2); }
  .tab-btn.active { background: var(--raised); color: var(--text); }
  .script-card {
    border: 1px solid var(--hairline);
    background: var(--deep);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .line-row {
    border: 1px solid var(--hairline);
    background: var(--card);
    border-radius: 8px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .notice {
    padding: 9px 12px;
    border-radius: 8px;
    font-size: 13px;
    border: 1px solid var(--hairline-strong);
    background: var(--raised);
  }
  .notice.ok { border-color: rgba(76, 195, 138, 0.35); background: var(--ok-soft); color: var(--ok); }
  .notice.warn { border-color: rgba(229, 169, 60, 0.35); background: var(--warn-soft); color: var(--warn); }
  .notice.err { border-color: rgba(229, 72, 77, 0.35); background: var(--err-soft); color: var(--err); }
  .progress-bar { height: 6px; border-radius: 999px; background: var(--deep); overflow: hidden; margin-top: 6px; }
  .progress-fill { height: 100%; background: var(--accent); transition: width 0.25s ease; }
  .log-box {
    max-height: 150px;
    overflow-y: auto;
    background: var(--deep);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 8px 10px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-2);
    white-space: pre-wrap;
  }
  .mode-switcher {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  @media (max-width: 680px) { .mode-switcher { grid-template-columns: 1fr; } }
  .mode-card {
    height: auto;
    padding: 11px 13px;
    border-radius: 10px;
    border: 1px solid var(--hairline-strong);
    background: var(--deep);
    color: var(--text);
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 10px;
    text-align: left;
  }
  .mode-card:hover:not(:disabled) { background: var(--raised); border-color: rgba(237, 237, 237, 0.28); }
  .mode-card.active {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .mode-dot {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    border: 2px solid var(--muted);
    flex: 0 0 auto;
    margin-top: 3px;
    position: relative;
  }
  .mode-card.active .mode-dot {
    border-color: var(--accent);
    background: var(--accent);
    box-shadow: inset 0 0 0 3px var(--deep);
  }
  .mode-title { font-size: 13px; font-weight: 600; display: block; line-height: 1.25; }
  .mode-desc { font-size: 11px; color: var(--text-2); display: block; margin-top: 3px; font-weight: 400; line-height: 1.35; }
  details.accordion {
    border: 1px solid var(--hairline);
    background: var(--deep);
    border-radius: 10px;
    overflow: hidden;
  }
  details.accordion > summary {
    list-style: none;
    cursor: pointer;
    padding: 10px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
    font-weight: 600;
    user-select: none;
  }
  details.accordion > summary::-webkit-details-marker { display: none; }
  details.accordion > summary:hover { background: rgba(255, 255, 255, 0.03); }
  .acc-meta { display: inline-flex; align-items: center; gap: 8px; font-weight: 400; font-size: 12px; color: var(--text-2); }
  .acc-chev { font-size: 11px; color: var(--muted); transition: transform 0.15s ease; }
  details.accordion[open] > summary .acc-chev { transform: rotate(90deg); color: var(--text); }
  .acc-body {
    padding: 12px 13px;
    border-top: 1px solid var(--hairline);
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand-left">
    <a class="btn sm" href="/#/game/${encodeURIComponent(id)}/highlights">&larr; Back to game</a>
    <div>
      <div class="row">
        <strong style="font-size:16px">${escapeHtml(titleTeams)}</strong>
        <span class="badge-exp">EXPERIMENTAL</span>
      </div>
      <div class="sub mono">${escapeHtml(titleDate)}${meta?.location ? ' · ' + escapeHtml(meta.location) : ''}</div>
    </div>
  </div>
  <div class="row">
    <button type="button" class="sm" id="cancelScript" hidden>Cancel writing</button>
    <span id="saveStateLabel" class="sub">Saved</span>
    <button type="button" id="btnSaveAll" class="primary">Save Project</button>
  </div>
</header>

<div id="globalNoticeHost" style="max-width:1480px;margin:12px auto 0;padding:0 20px"></div>
<div id="jobBannerHost" style="max-width:1480px;margin:10px auto 0;padding:0 20px"></div>

<main class="shell">
  <section class="stack">
    <div class="card stack">
      <div class="row-between">
        <strong>Game Video &amp; Moment Picker</strong>
        <span class="mono sub" id="videoClockReadout">00:00 / 00:00</span>
      </div>
      <video id="gameVideo" class="player" controls preload="metadata" src="/api/games/${encodeURIComponent(id)}/video?kind=${encodeURIComponent(videoKind || 'raw')}"></video>
      <div class="row-between">
        <div class="row">
          <button type="button" class="sm" id="btnSeekBack5">-5s</button>
          <button type="button" class="sm" id="btnSeekBack1">-1s</button>
          <button type="button" class="sm" id="btnPlayToggle">Play / Pause</button>
          <button type="button" class="sm" id="btnSeekFwd1">+1s</button>
          <button type="button" class="sm" id="btnSeekFwd5">+5s</button>
        </div>
        <span class="sub">Shortcuts: <code class="mono">Space</code> play/pause · <code class="mono">&larr;/&rarr;</code> &plusmn;1s</span>
      </div>
      <div id="timelineStrip" class="strip-wrap" title="Click anywhere on timeline to seek"></div>
    </div>

    <div class="card stack">
      <div class="row-between">
        <strong>+ Add Interesting Moment at Current Time</strong>
        <span class="mono sub" id="addAtTimeLabel">@ 00:00</span>
      </div>
      <div class="grid-3">
        <label class="field">Type
          <select id="newMomentType"></select>
        </label>
        <label class="field">Team
          <select id="newMomentTeam"></select>
        </label>
        <label class="field">Player (optional)
          <input id="newMomentPlayer" type="text" list="rosterDatalist" placeholder="e.g. Corrigan Lewis" />
        </label>
      </div>
      <datalist id="rosterDatalist"></datalist>
      <div class="grid-3">
        <label class="field" style="grid-column: span 2;">Play description / commentary cue
          <input id="newMomentNote" type="text" placeholder="e.g. Glove save on breakaway, big hit at blue line" />
        </label>
        <div class="row" style="align-items:flex-end;justify-content:space-between;">
          <div class="row" style="gap:10px;height:34px;">
            <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text-2);">
              <input type="checkbox" id="newMomentSiren" /> Horn
            </label>
            <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text-2);">
              <input type="checkbox" id="newMomentReplay" /> Slow-mo replay
            </label>
          </div>
          <button type="button" id="btnAddMoment" class="accent">Add Moment</button>
        </div>
      </div>
    </div>

    <div class="card stack">
      <div class="row-between">
        <strong>Highlight Moments (<span id="momentCountLabel">0</span>)</strong>
        <div class="row">
          <button type="button" class="sm" id="btnSelectAllMoments">Include All</button>
          <button type="button" class="sm" id="btnGoalsOnlyMoments">Goals Only</button>
        </div>
      </div>
      <details class="stack">
        <summary>Find more moments · Local audio scan</summary>
        <p class="sub">Find loud reactions, impacts and whistles outside known goals. Review each suggestion before adding it.</p>
        <button class="sm" id="scanAudio">Scan rink audio</button>
        <div id="audioSuggestions" class="stack sub"></div>
      </details>
      <div id="momentsListHost" class="moment-list"></div>
    </div>
  </section>

  <section class="card stack">
    <video controls hidden id="clipPlayer" style="width:100%;border-radius:10px"></video>
    <div id="modeSwitcherHost" class="stack" style="gap:6px"></div>
    <div class="row-between">
      <div id="workflowTabsHost" class="tabs" role="tablist"></div>
    </div>
    <div class="sub" style="line-height:1.6" id="usageEstimate"></div>
    <div id="tabBodyHost" class="stack"></div>
  </section>
</main>

<script>
const BOOT = ${safeBoot};
let project = JSON.parse(JSON.stringify(BOOT.project || {}));
let activeTab = 'setup';
let dirty = false;
let editVersion = 0;
let saving = false;
let pendingRender = false;
const pendingActions = new Set();
let frameSeek;
let activeJob = null;
let segmentPreviewUrls = {};
let highlightsVideoVersion = Date.now();
let lastAiCommentaryMode = project.settings?.commentaryMode === 'solo' ? 'solo' : 'duo';
const openAccordions = new Set();

${mapRawTimeToEdited.toString()}
${mapEditedTimeToRaw.toString()}
${autoSyncEnabled.toString()}
const hlApi = '/api/games/' + encodeURIComponent(BOOT.id) + '/highlights/';
const videoTime = raw => BOOT.videoKind === 'edited' ? mapRawTimeToEdited(raw, BOOT.segments, BOOT.transitionSec) : Number(raw);
const gameTime = t => BOOT.videoKind === 'edited' ? mapEditedTimeToRaw(t, BOOT.segments, BOOT.transitionSec) : t;
const dollars = n => n == null ? 'pricing unavailable' : '$' + n.toFixed(4);
let estimateTimer;
let estimateVersion = 0;
function commentaryOptions(s) {
  const vision = s.analyzeClipsWithAi !== false;
  const voiceOff = s.voiceProvider === 'none';
  return '<div class="stack" style="padding:12px;border:1px solid var(--hairline);border-radius:10px">' +
    '<label class="field">Voiceover<select id="setVoiceProvider">' +
      '<option value="gemini"' + (voiceOff ? '' : ' selected') + '>Gemini TTS</option>' +
      '<option value="none"' + (voiceOff ? ' selected' : '') + '>Off · Rink audio only</option></select></label>' +
    '<label class="sub"><input type="checkbox" id="setAnalyzeClips" ' + (vision ? 'checked ' : '') +
      (!BOOT.geminiTtsConfigured && !vision ? 'disabled ' : '') + '> Send muted clips to Gemini for video analysis</label>' +
    (!BOOT.geminiTtsConfigured && !voiceOff
      ? '<div class="notice warn">Configure a Google AI Studio key for narration or turn off Voiceover.</div>' : '') +
    '</div>';
}

async function requestScript(action, payload) {
  if (saving || pendingRender) throw new Error('Wait for the current project request to finish.');
  const controller = new AbortController();
  const main = document.querySelector('main');
  const cancel = document.getElementById('cancelScript');
  const save = document.getElementById('btnSaveAll');
  main.inert = true;
  save.disabled = true;
  cancel.hidden = false;
  cancel.onclick = () => controller.abort();
  try {
    return await apiPost(hlApi + action, payload, controller.signal);
  } catch (err) {
    if (controller.signal.aborted) throw new Error('Writing cancelled. Your previous script is unchanged.');
    throw err;
  } finally {
    main.inert = false;
    save.disabled = false;
    cancel.hidden = true;
  }
}

function scheduleEstimate() {
  const host = document.getElementById('usageEstimate');
  const version = ++estimateVersion;
  clearTimeout(estimateTimer);
  if (isLocalOnlyMode()) {
    host.textContent = 'Local processing · No AI calls · $0';
    return;
  }
  host.textContent = 'Estimating AI usage…';
  estimateTimer = setTimeout(async () => {
    try {
      const d = await apiPost(hlApi + 'estimate', { project });
      if (estimateVersion !== version) return;
      const scriptCost = 'Full script · ~' + d.inputTokens + ' input / ' + d.outputTokens + ' output tokens · ' + dollars(d.scriptUsd);
      const voiceCost = project.settings.voiceProvider === 'none' ? 'Rink audio only · $0' :
        'Gemini voiceover · ' + d.calls + ' new calls (~' + d.seconds + 's) · ' + d.cached + ' cached · ' + dollars(d.voiceUsd);
      host.innerHTML = '<strong>Estimated AI usage</strong><br>' + scriptCost + '<br>' + voiceCost +
        '<br><small>Standard USD rates. Excludes retries, reasoning, voice design and rewrites. Missing lines use template calls.</small>' +
        (d.stale.length ? '<div class="notice warn">' + d.stale.length + ' segments may be outdated. Revisit Commentary Script to rewrite them or regenerate the script. <details><summary>Show segments</summary>' + esc(d.stale.join(', ')) + '</details></div>' : '');
    } catch (err) {
      if (version === estimateVersion) host.textContent = 'Estimate unavailable · ' + err.message;
    }
  }, 400);
}

async function checkCommentary(momentId) {
  if (isLocalOnlyMode() || project.settings.voiceProvider === 'none') return true;
  const d = await apiPost(hlApi + 'estimate', { project, momentId });
  if (d.calls && !BOOT.geminiTtsConfigured) throw new Error('Some voices are uncached. Choose Off for Voiceover in Setup or configure Google AI Studio.');
  const warnings = [];
  if (d.stale.length) warnings.push('Outdated script for ' + d.stale.join(', ') + '.');
  if (d.missing.length) warnings.push('Template commentary will be used for ' + d.missing.join(', ') + '.');
  return !warnings.length || confirm(warnings.join(' ') + ' Continue with this audio?');
}

async function previewClip(momentId) {
  if (activeJob || pendingRender) return;
  if (project.moments.some(m => m.id === momentId && m.included === false)) {
    showNotice('Include this moment before previewing.', 'err');
    return;
  }
  pendingRender = true;
  try {
    syncInputsToProject();
    if (!await checkCommentary(momentId)) return;
    const d = await apiPost(hlApi + 'preview', { project, momentId });
    activeJob = d.job;
    renderJobBanner();
    renderMomentsList();
  } catch (err) {
    showNotice(err.message, 'err');
  } finally {
    pendingRender = false;
  }
}

async function withPendingButton(key, event, action) {
  if (pendingActions.has(key)) return;
  pendingActions.add(key);
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await action();
  } catch (err) {
    showNotice(err.message, 'err');
  } finally {
    pendingActions.delete(key);
    button.disabled = false;
  }
}

document.getElementById('scanAudio').onclick = async e => {
  const button = e.currentTarget;
  button.disabled = true;
  const list = document.getElementById('audioSuggestions');
  list.textContent = 'Scanning rink audio locally…';
  try {
    const { suggestions } = await apiPost(hlApi + 'suggest', { project });
    list.textContent = suggestions.length ? 'Review each sound spike before adding it. Choose a type or dismiss it.' : 'No distinct audio peaks found away from existing moments.';
    for (const p of suggestions) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = '<button class="sm">' + fmtTime(videoTime(p.rawTime)) + ' · +' + p.rise + ' dB</button>' +
        '<select aria-label="Suggested moment type">' + ['other','save','shot','chance','hit','penalty'].map(t =>
          '<option value="' + t + '">' + esc(BOOT.momentTypeLabels[t]) + '</option>').join('') + '</select>' +
        '<button class="sm primary">Add</button><button class="sm">Dismiss</button>';
      const [play, add, drop] = row.querySelectorAll('button');
      play.onclick = () => { seekVideo(videoTime(p.rawTime) - 5); video.play().catch(() => {}); };
      drop.onclick = () => row.remove();
      add.onclick = () => {
        project.moments.push({ id: 'm-' + Date.now().toString(36), type: row.querySelector('select').value,
          source: 'suggestion', included: true, rawTime: p.rawTime, period: p.period, replay: false, siren: false,
          leadSec: project.settings.clipLeadSec, tailSec: project.settings.clipTailSec, commOffsetSec: project.settings.defaultMomentCommOffsetSec });
        project.moments.sort((a,b) => a.rawTime - b.rawTime);
        row.remove();
        setDirty(true);
        renderMomentsList();
      };
      list.append(row);
    }
  } catch (err) { list.textContent = err.message; }
  finally { button.disabled = false; }
};

function isLocalOnlyMode() {
  return project.settings?.commentaryMode === 'none';
}

function setHighlightMode(targetMode) {
  if ((targetMode === 'local') === isLocalOnlyMode()) return;
  syncInputsToProject();
  const s = project.settings || (project.settings = {});
  if (targetMode === 'local') {
    if (s.commentaryMode === 'duo' || s.commentaryMode === 'solo') {
      lastAiCommentaryMode = s.commentaryMode;
    }
    s.commentaryMode = 'none';
    s.includeBookendClips = false;
    if (activeTab === 'script') activeTab = 'render';
  } else {
    s.commentaryMode = lastAiCommentaryMode || 'duo';
    s.includeBookendClips = true;
  }
  setDirty(true);
  renderWorkflowChrome();
  renderMomentsList();
  renderTabBody();
}

function renderWorkflowChrome() {
  const localOnly = isLocalOnlyMode();
  const modeHost = document.getElementById('modeSwitcherHost');
  if (modeHost) {
    modeHost.innerHTML =
      '<div class="mode-switcher" role="radiogroup" aria-label="Highlight mode">' +
        '<button type="button" class="mode-card' + (localOnly ? ' active' : '') + '" data-mode="local" aria-pressed="' + (localOnly ? 'true' : 'false') + '">' +
          '<span class="mode-dot"></span>' +
          '<span><span class="mode-title">Local Only (No AI)</span><span class="mode-desc">100% offline · Rink audio, goal horn &amp; slow-mo replays</span></span>' +
        '</button>' +
        '<button type="button" class="mode-card' + (!localOnly ? ' active' : '') + '" data-mode="ai" aria-pressed="' + (!localOnly ? 'true' : 'false') + '">' +
          '<span class="mode-dot"></span>' +
          '<span><span class="mode-title">AI Commentary</span><span class="mode-desc">Write with your configured AI providers</span></span>' +
        '</button>' +
      '</div>';
    modeHost.querySelectorAll('.mode-card').forEach((btn) => {
      btn.addEventListener('click', () => setHighlightMode(btn.dataset.mode));
    });
  }

  const tabsHost = document.getElementById('workflowTabsHost');
  if (tabsHost) {
    if (localOnly && activeTab === 'script') activeTab = 'render';
    const tabs = localOnly
      ? [
          { key: 'setup', label: '1. Setup' },
          { key: 'render', label: '2. Render &amp; Watch' },
        ]
      : [
          { key: 'setup', label: '1. Setup' },
          { key: 'script', label: '2. Commentary Script' },
          { key: 'render', label: '3. Render &amp; Watch' },
        ];
    tabsHost.innerHTML = tabs
      .map((t) => '<button type="button" class="tab-btn' + (activeTab === t.key ? ' active' : '') + '" data-tab="' + t.key + '">' + t.label + '</button>')
      .join('');
    tabsHost.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncInputsToProject();
        activeTab = btn.dataset.tab;
        renderWorkflowChrome();
        renderTabBody();
      });
    });
  }
}

const video = document.getElementById('gameVideo');

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + p(m) + ':' + p(r) : p(m) + ':' + p(r);
}

function showNotice(msg, kind) {
  const host = document.getElementById('globalNoticeHost');
  if (!msg) { host.innerHTML = ''; return; }
  host.innerHTML = '<div class="notice ' + (kind || '') + '">' + esc(msg) + '</div>';
}

function setDirty(flag) {
  scheduleEstimate();
  dirty = Boolean(flag);
  if (dirty) editVersion++;
  const el = document.getElementById('saveStateLabel');
  if (el) el.textContent = dirty ? 'Unsaved changes' : 'Saved';
}

async function apiPost(url, body, signal) {
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Token': BOOT.studioToken,
    },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
  return data;
}

function seekVideo(sec) {
  if (!video) return;
  const clamped = Math.max(0, Math.min(Number(video.duration) || BOOT.duration || 36000, Number(sec) || 0));
  video.currentTime = clamped;
}

function populateAddMomentForm() {
  const typeSel = document.getElementById('newMomentType');
  typeSel.innerHTML = BOOT.momentTypes
    .filter((t) => t !== 'goal')
    .concat(['goal'])
    .map((t) => '<option value="' + esc(t) + '">' + esc(BOOT.momentTypeLabels[t] || t) + '</option>')
    .join('');
  typeSel.value = 'save';

  const teamSel = document.getElementById('newMomentTeam');
  const teamOpts = [project.awayTeam, project.homeTeam].filter(Boolean);
  teamSel.innerHTML = teamOpts.map((t) => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('') + '<option value="">Neutral / Either</option>';
  if (project.ourTeam && teamOpts.includes(project.ourTeam)) teamSel.value = project.ourTeam;

  const dl = document.getElementById('rosterDatalist');
  dl.innerHTML = (BOOT.rosterPlayers || [])
    .map((p) => '<option value="' + esc(p.name) + '">' + esc((p.jersey ? '#' + p.jersey + ' ' : '') + p.name + ' (' + p.team + ')') + '</option>')
    .join('');
}

function renderTimelineStrip() {
  const strip = document.getElementById('timelineStrip');
  const dur = Math.max(Number(video.duration) || BOOT.duration || 1, 1);
  const segHtml = (BOOT.segments || []).map((s, i) => {
    const left = Math.max(0, Math.min(100, (videoTime(s.start) / dur) * 100));
    const width = Math.max(0.5, Math.min(100 - left, ((videoTime(s.end) - videoTime(s.start)) / dur) * 100));
    return '<div class="strip-seg" style="left:' + left.toFixed(2) + '%;width:' + width.toFixed(2) + '%">P' + (i + 1) + '</div>';
  }).join('');
  const markersHtml = (project.moments || []).map((m) => {
    const left = Math.max(0, Math.min(100, (videoTime(m.rawTime) / dur) * 100));
    const cls = m.type === 'goal' ? 'goal' : 'manual';
    return '<div class="strip-marker ' + cls + '" style="left:' + left.toFixed(2) + '%" data-seek="' + videoTime(m.rawTime) + '" title="' + esc((BOOT.momentTypeLabels[m.type] || m.type) + ' @ ' + fmtTime(videoTime(m.rawTime))) + '"></div>';
  }).join('');
  const curLeft = Math.max(0, Math.min(100, ((Number(video.currentTime) || 0) / dur) * 100));
  strip.innerHTML = segHtml + markersHtml + '<div class="strip-playhead" id="stripPlayhead" style="left:' + curLeft.toFixed(2) + '%"></div>';
}

function renderMomentsList() {
  const host = document.getElementById('momentsListHost');
  const moments = Array.isArray(project.moments) ? project.moments : [];
  const includedCount = moments.filter((m) => m.included !== false).length;
  document.getElementById('momentCountLabel').textContent = includedCount + ' / ' + moments.length + ' included';

  if (moments.length === 0) {
    host.innerHTML = '<div class="notice">No moments yet. Scrub the video above and click Add Moment.</div>';
    renderTimelineStrip();
    return;
  }

  const localOnly = isLocalOnlyMode();
  host.innerHTML = moments.map((m, idx) => {
    const typeLabel = BOOT.momentTypeLabels[m.type] || m.type;
    const isGoal = m.type === 'goal';
    return '<div class="moment-item' + (m.included === false ? ' excluded' : '') + '" data-idx="' + idx + '">' +
      '<div class="row-between">' +
        '<div class="row">' +
          '<input type="checkbox" class="m-inc" ' + (m.included !== false ? 'checked' : '') + ' title="Include in highlight reel" />' +
          '<button type="button" class="sm mono m-seek" title="Jump video to moment">' + fmtTime(videoTime(m.rawTime)) + '</button>' +
          '<span class="pill' + (isGoal ? '' : ' manual') + '">' + esc(typeLabel) + '</span>' +
          '<span class="sub mono">P' + esc(m.period || 1) + (m.score ? ' · ' + esc(m.score) : '') + '</span>' +
          (m.siren ? '<span class="pill siren">Horn</span>' : '') +
          (m.replay ? '<span class="pill">Replay</span>' : '') +
        '</div>' +
        '<div class="row">' +
          '<label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text-2)"><input type="checkbox" class="m-siren" ' + (m.siren ? 'checked' : '') + ' /> Horn</label>' +
          '<label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text-2)"><input type="checkbox" class="m-replay" ' + (m.replay ? 'checked' : '') + ' /> Replay</label>' +
          '<button class="sm m-preview" ' + (activeJob || m.included === false ? 'disabled' : '') + '>Preview clip</button>' +
          '<button type="button" class="sm m-short" ' + (activeJob ? 'disabled' : '') + ' title="Export as 9:16 vertical Short / Reel">9:16 Short</button>' +
          (m.source !== 'plan' ? '<button type="button" class="sm danger m-del">Remove</button>' : '') +
        '</div>' +
      '</div>' +
      '<div class="grid-3">' +
        '<label class="field">Team<input type="text" class="m-team" value="' + esc(m.team || '') + '" /></label>' +
        '<label class="field">Player<input type="text" class="m-player" value="' + esc(m.player || '') + '" list="rosterDatalist" /></label>' +
        (localOnly
          ? '<div class="grid-2">' +
              '<label class="field">Lead (s)<input type="number" class="m-lead" min="2" max="25" value="' + esc(m.leadSec ?? 8) + '" /></label>' +
              '<label class="field">Tail (s)<input type="number" class="m-tail" min="1" max="20" value="' + esc(m.tailSec ?? 5) + '" /></label>' +
            '</div>'
          : '<div class="grid-3">' +
              '<label class="field">Lead (s)<input type="number" class="m-lead" min="2" max="25" value="' + esc(m.leadSec ?? 8) + '" /></label>' +
              '<label class="field">Tail (s)<input type="number" class="m-tail" min="1" max="20" value="' + esc(m.tailSec ?? 5) + '" /></label>' +
              '<label class="field" title="Commentary start relative to moment (T-1.5 = starts 1.5s before)">Voice (s)<input type="number" class="m-comm-offset" ' + (isGoal && autoSyncEnabled(m) ? 'disabled' : '') + ' step="0.25" min="-6" max="4" value="' + esc(m.commOffsetSec ?? (isGoal ? -1.5 : -0.5)) + '" /></label>' +
            '</div>') +
      '</div>' +
      (!localOnly && isGoal ? '<label class="sub"><input type="checkbox" class="m-auto" ' + (autoSyncEnabled(m) ? 'checked' : '') + '> Auto-sync goal call · Uncheck to set voice timing manually</label>' : '') +
      (m.replay ? '<details><summary class="sub">Replay framing · ' + esc(m.zoom || 1) + '×</summary><div class="grid-3">' +
        '<label class="field">Zoom<input class="m-zoom" type="number" min="1" max="2.5" step="0.05" value="' + esc(m.zoom || 1) + '"></label>' +
        '<label class="field">Focus X (%)<input class="m-x" type="number" min="0" max="100" value="' + Math.round((m.focusX ?? 0.5)*100) + '"></label>' +
        '<label class="field">Focus Y (%)<input class="m-y" type="number" min="0" max="100" value="' + Math.round((m.focusY ?? 0.5)*100) + '"></label></div>' +
        '<button type="button" class="sm m-pick">Pick focus on frame</button>' +
        '<canvas hidden class="m-frame" style="width:100%;cursor:crosshair;border-radius:8px"></canvas>' +
        '<div class="sub">Pick the player or net to zoom and pan locally. Set 1× to keep the full frame.</div></details>' : '') +
      '<label class="field">' + (localOnly ? 'Note (optional)' : 'Commentary cue / note') + '<input type="text" class="m-note" value="' + esc(m.note || '') + '" placeholder="' + (localOnly ? 'Optional label for chapters / reference' : 'Optional play detail for commentator') + '" /></label>' +
    '</div>';
  }).join('');

  host.querySelectorAll('.moment-item').forEach((card) => {
    const idx = Number(card.dataset.idx);
    const m = project.moments[idx];
    const isGoal = m.type === 'goal';
    card.querySelector('.m-preview').onclick = () => previewClip(m.id);
    card.querySelector('.m-auto')?.addEventListener('change', e => {
      m.autoSync = e.target.checked;
      card.querySelector('.m-comm-offset').disabled = m.autoSync;
      setDirty(true);
    });
    const frame = card.querySelector('.m-frame');
    card.querySelector('.m-pick')?.addEventListener('click', () => {
      frameSeek?.abort();
      const controller = new AbortController();
      frameSeek = controller;
      video.pause();
      const showFrame = () => {
        controller.abort();
        if (!video.videoWidth || !card.isConnected) return;
        frame.width = video.videoWidth;
        frame.height = video.videoHeight;
        frame.getContext('2d').drawImage(video, 0, 0);
        frame.hidden = false;
      };
      const target = videoTime(m.rawTime);
      if (Math.abs(video.currentTime - target) < 0.05) {
        if (video.readyState >= 2) showFrame();
        else video.addEventListener('loadeddata', showFrame, { once: true, signal: controller.signal });
      } else {
        video.addEventListener('seeked', showFrame, { once: true, signal: controller.signal });
        seekVideo(target);
      }
    });
    frame?.addEventListener('click', e => {
      const rect = frame.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      m.focusX = Math.max(0, Math.min(100, Math.round(100 * (e.clientX - rect.left) / rect.width))) / 100;
      m.focusY = Math.max(0, Math.min(100, Math.round(100 * (e.clientY - rect.top) / rect.height))) / 100;
      if (!(m.zoom > 1)) m.zoom = 1.6;
      card.querySelector('.m-zoom').value = m.zoom;
      card.querySelector('.m-x').value = Math.round(m.focusX * 100);
      card.querySelector('.m-y').value = Math.round(m.focusY * 100);
      card.querySelector('summary').textContent = 'Replay framing · ' + m.zoom + '×';
      frame.hidden = true;
      setDirty(true);
      showNotice('Focus selected. Use Preview clip to check the replay.', 'ok');
    });
    for (const [cls, field, divisor] of [['zoom','zoom',1],['x','focusX',100],['y','focusY',100]]) {
      card.querySelector('.m-' + cls)?.addEventListener('change', e => {
        const value = e.target.valueAsNumber;
        if (Number.isFinite(value)) {
          m[field] = Math.min(Number(e.target.max), Math.max(Number(e.target.min), value)) / divisor;
        }
        m[field] ??= field === 'zoom' ? 1 : 0.5;
        e.target.value = Math.round(m[field] * divisor * 100) / 100;
        if (field === 'zoom') card.querySelector('summary').textContent = 'Replay framing · ' + m.zoom + '×';
        setDirty(true);
      });
    }
    card.querySelector('.m-inc').addEventListener('change', (e) => { m.included = e.target.checked; card.querySelector('.m-preview').disabled = !m.included || !!activeJob; card.classList.toggle('excluded', !m.included); setDirty(true); updateMomentCount(); });
    card.querySelector('.m-seek').addEventListener('click', () => { seekVideo(Math.max(0, videoTime(m.rawTime) - 3)); video.play().catch(() => {}); });
    card.querySelector('.m-siren').addEventListener('change', (e) => { m.siren = e.target.checked; setDirty(true); renderMomentsList(); });
    card.querySelector('.m-replay').addEventListener('change', (e) => { m.replay = e.target.checked; setDirty(true); renderMomentsList(); });
    card.querySelector('.m-team').addEventListener('input', (e) => { m.team = e.target.value; setDirty(true); });
    card.querySelector('.m-player').addEventListener('input', (e) => { m.player = e.target.value; setDirty(true); });
    card.querySelector('.m-lead').addEventListener('change', (e) => { m.leadSec = Number(e.target.value) || 8; setDirty(true); });
    card.querySelector('.m-tail').addEventListener('change', (e) => { m.tailSec = Number(e.target.value) || 5; setDirty(true); });
    card.querySelector('.m-comm-offset')?.addEventListener('change', (e) => {
      const v = Number(e.target.value);
      m.commOffsetSec = Number.isFinite(v) ? v : (isGoal ? -1.5 : -0.5);
      setDirty(true);
    });
    card.querySelector('.m-note').addEventListener('input', (e) => { m.note = e.target.value; setDirty(true); });
    card.querySelector('.m-short')?.addEventListener('click', () => exportVerticalShort(m.id));
    card.querySelector('.m-del')?.addEventListener('click', () => { project.moments.splice(idx, 1); setDirty(true); renderMomentsList(); });
  });

  renderTimelineStrip();
}

function updateMomentCount() {
  const moments = Array.isArray(project.moments) ? project.moments : [];
  const includedCount = moments.filter((m) => m.included !== false).length;
  document.getElementById('momentCountLabel').textContent = includedCount + ' / ' + moments.length + ' included';
}

function syncInputsToProject() {
  const s = project.settings || (project.settings = {});
  const graphics = document.getElementById('setGraphics');
  if (graphics) s.broadcastGraphics = graphics.checked;
  const ourSel = document.getElementById('setOurTeam');
  if (ourSel) project.ourTeam = ourSel.value;
  const ctxEl = document.getElementById('setIntroContext');
  if (ctxEl) project.introContext = ctxEl.value;
  const personality = document.getElementById('setPersonality');
  if (personality) s.personality = personality.value;
  const modeEl = document.getElementById('setCommMode');
  if (modeEl) {
    s.commentaryMode = modeEl.value;
    if (modeEl.value === 'duo' || modeEl.value === 'solo') lastAiCommentaryMode = modeEl.value;
  }
  const pbpEl = document.getElementById('setPbpVoice');
  if (pbpEl) s.playByPlayVoice = pbpEl.value;
  const colEl = document.getElementById('setColorVoice');
  if (colEl) s.colorVoice = colEl.value;
  const ttsEl = document.getElementById('setTtsModel');
  if (ttsEl) s.ttsModel = ttsEl.value;
  const sirenChk = document.getElementById('setSirenEnabled');
  if (sirenChk) s.sirenEnabled = sirenChk.checked;
  const sirenFileEl = document.getElementById('setSirenFile');
  if (sirenFileEl) s.sirenFile = sirenFileEl.value.trim();
  const sirenVolEl = document.getElementById('setSirenVol');
  if (sirenVolEl) s.sirenVolume = Number(sirenVolEl.value) || 0.55;
  const duckEl = document.getElementById('setRinkDuck');
  if (duckEl) s.rinkAudioDuck = Number(duckEl.value) || 0.28;
  const leadEl = document.getElementById('setDefLead');
  if (leadEl) s.clipLeadSec = Number(leadEl.value) || 8;
  const tailEl = document.getElementById('setDefTail');
  if (tailEl) s.clipTailSec = Number(tailEl.value) || 5;
  const introEl = document.getElementById('setIntroSec');
  if (introEl) s.introClipSec = Number(introEl.value) || 12;
  const interEl = document.getElementById('setIntermissionSec');
  if (interEl) s.intermissionCardSec = Number(interEl.value) || 8;
  const outroEl = document.getElementById('setOutroSec');
  if (outroEl) s.outroClipSec = Number(outroEl.value) || 10;
  const transEl = document.getElementById('setTransitionSec');
  if (transEl) s.transitionSec = Number(transEl.value) || 0;
  const repEnEl = document.getElementById('setReplayEnabled');
  if (repEnEl) s.replayEnabled = repEnEl.checked;
  const repLeadEl = document.getElementById('setReplayLead');
  if (repLeadEl) s.replayLeadSec = Number(repLeadEl.value) || 2.5;
  const repTailEl = document.getElementById('setReplayTail');
  if (repTailEl) s.replayTailSec = Number(repTailEl.value) || 1.5;
  const repSpeedEl = document.getElementById('setReplaySpeed');
  if (repSpeedEl) s.replaySpeed = Number(repSpeedEl.value) || 0.5;
  const upEl = document.getElementById('setUpscale');
  if (upEl) s.upscale = upEl.value;
  const analyzeChk = document.getElementById('setAnalyzeClips');
  if (analyzeChk) s.analyzeClipsWithAi = analyzeChk.checked;
  const voice = document.getElementById('setVoiceProvider');
  if (voice) s.voiceProvider = voice.value;
  const badgeChk = document.getElementById('setReplayBadge');
  if (badgeChk) s.replayBadge = badgeChk.checked;
  const stingerChk = document.getElementById('setReplayStinger');
  if (stingerChk) s.replayStinger = stingerChk.checked;
  const smartDuckChk = document.getElementById('setHornSmartDuck');
  if (smartDuckChk) s.hornSmartDuck = smartDuckChk.checked;
  const bookendsChk = document.getElementById('setIncludeBookends');
  if (bookendsChk) s.includeBookendClips = bookendsChk.checked;
}

function renderAccordion(key, title, summaryText, bodyHtml) {
  const isOpen = openAccordions.has(key);
  return '<details class="accordion" data-acc="' + esc(key) + '"' + (isOpen ? ' open' : '') + '>' +
    '<summary>' +
      '<span>' + title + '</span>' +
      '<span class="acc-meta"><span>' + esc(summaryText) + '</span><span class="acc-chev">&#9654;</span></span>' +
    '</summary>' +
    '<div class="acc-body">' + bodyHtml + '</div>' +
  '</details>';
}

function renderTabBody() {
  scheduleEstimate();
  const host = document.getElementById('tabBodyHost');
  // Capture synchronously before replacing the controls, even if the browser
  // hasn't dispatched the native toggle event yet.
  for (const panel of host.querySelectorAll('details.accordion')) {
    if (panel.open) openAccordions.add(panel.dataset.acc);
    else openAccordions.delete(panel.dataset.acc);
  }
  const s = project.settings || {};
  const localOnly = isLocalOnlyMode();
  const voiceOff = s.voiceProvider === 'none';
  const canWrite = BOOT.aiConfigured;

  if (activeTab === 'setup') {
    const teamCandidates = Array.from(new Set([project.awayTeam, project.homeTeam, ...(BOOT.teams || [])].filter(Boolean)));
    const ourOpts = ['<option value="">(none)</option>'].concat(
      teamCandidates.map((t) => '<option value="' + esc(t) + '"' + (t === project.ourTeam ? ' selected' : '') + '>' + esc(t) + '</option>')
    ).join('');
    const dv = BOOT.designedVoices || {};
    const pbpList = [
      ...(dv.playByPlay?.id ? [{ value: dv.playByPlay.id, label: 'Custom: ' + (dv.playByPlay.displayName || 'Hockey Play-by-Play') }] : []),
      ...BOOT.voicePresets.playByPlay.map((v) => ({ value: v, label: v })),
    ];
    const colList = [
      ...(dv.color?.id ? [{ value: dv.color.id, label: 'Custom: ' + (dv.color.displayName || 'Hockey Color Analyst') }] : []),
      ...BOOT.voicePresets.color.map((v) => ({ value: v, label: v })),
    ];
    if (s.playByPlayVoice && !pbpList.some((x) => x.value === s.playByPlayVoice)) {
      pbpList.unshift({ value: s.playByPlayVoice, label: s.playByPlayVoice });
    }
    if (s.colorVoice && !colList.some((x) => x.value === s.colorVoice)) {
      colList.unshift({ value: s.colorVoice, label: s.colorVoice });
    }
    const pbpOpts = pbpList.map((o) => '<option value="' + esc(o.value) + '"' + (o.value === (s.playByPlayVoice || 'Fenrir') ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
    const colOpts = colList.map((o) => '<option value="' + esc(o.value) + '"' + (o.value === (s.colorVoice || 'Charon') ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
    const repSpeedVal = String(s.replaySpeed ?? 0.5);
    const repSpeedOpts = ['0.25', '0.5', '0.65', '0.75'].map((v) => '<option value="' + v + '"' + (v === repSpeedVal ? ' selected' : '') + '>' + v + 'x</option>').join('');

    const aiSummary = (s.commentaryMode === 'solo' ? 'Solo' : 'Two-person') + ' · ' + (s.playByPlayVoice || 'Fenrir') + (s.commentaryMode === 'solo' ? '' : ' / ' + (s.colorVoice || 'Charon'));
    const aiBody =
      '<label class="field">Commentary personality<select id="setPersonality">' +
      Object.entries(BOOT.personalities).map(([k,p]) => '<option value="' + k + '" ' + (s.personality === k ? 'selected' : '') + '>' + esc(p[0]) + '</option>').join('') +
      '</select></label><div class="sub">Changing personality selects a voice pair. Adjust either voice below. Regenerate the script to change the writing.</div>' +
      '<div class="grid-2">' +
        '<label class="field">Commentary Booth' +
          '<select id="setCommMode">' +
            '<option value="duo"' + (s.commentaryMode !== 'solo' ? ' selected' : '') + '>Two-person booth (Play-by-Play + Color)</option>' +
            '<option value="solo"' + (s.commentaryMode === 'solo' ? ' selected' : '') + '>Single Play-by-Play</option>' +
          '</select>' +
        '</label>' +
        '<label class="field">Gemini TTS Model' +
          '<select id="setTtsModel">' +
            '<option value="gemini-3.8-flash-tts"' + (s.ttsModel !== 'gemini-3.8-flash-lite-tts' ? ' selected' : '') + '>gemini-3.8-flash-tts (highest quality)</option>' +
            '<option value="gemini-3.8-flash-lite-tts"' + (s.ttsModel === 'gemini-3.8-flash-lite-tts' ? ' selected' : '') + '>gemini-3.8-flash-lite-tts (faster)</option>' +
          '</select>' +
        '</label>' +
        '<label class="field">Play-by-Play Voice<select id="setPbpVoice">' + pbpOpts + '</select></label>' +
        '<label class="field"' + (s.commentaryMode === 'solo' ? ' style="opacity:0.45"' : '') + '>Color Analyst Voice<select id="setColorVoice"' + (s.commentaryMode === 'solo' ? ' disabled' : '') + '>' + colOpts + '</select></label>' +
      '</div>' +
      '<div class="row"><button type="button" id="btnAudition" class="sm" ' + (!voiceOff && BOOT.geminiTtsConfigured ? '' : 'disabled') + '>Audition voices</button>' +
        '<span class="sub">One TTS request unless cached</span></div>' +
      '<audio controls hidden id="boothSample" style="width:100%"></audio>' +
      '<div class="row-between">' +
        '<span class="sub">Design custom Gemini voices for this personality and reuse them across games.</span>' +
        '<button type="button" class="sm" id="btnDesignVoices" ' + (voiceOff || !BOOT.geminiTtsConfigured ? 'disabled title="Configure Google AI Studio API key in Settings"' : '') + '>' + (dv.playByPlay?.id ? 'Redesign Broadcast Voices' : 'Design Broadcast Voices') + '</button>' +
      '</div>' +
      (dv.playByPlay?.sampleFile || dv.color?.sampleFile
        ? '<div class="grid-2">' +
            (dv.playByPlay?.sampleFile ? '<div><div class="sub">Play-by-Play sample</div><audio controls style="width:100%;height:30px" src="/api/games/' + encodeURIComponent(BOOT.id) + '/highlights/voice-sample/' + esc(dv.playByPlay.sampleFile) + '"></audio></div>' : '<div></div>') +
            (dv.color?.sampleFile ? '<div><div class="sub">Color Analyst sample</div><audio controls style="width:100%;height:30px" src="/api/games/' + encodeURIComponent(BOOT.id) + '/highlights/voice-sample/' + esc(dv.color.sampleFile) + '"></audio></div>' : '<div></div>') +
          '</div>'
        : '');

    const replaySummary = (s.replayEnabled !== false ? 'On' : 'Off') + ' · ' + (s.replayLeadSec ?? 2.5) + 's/' + (s.replayTailSec ?? 1.5) + 's · ' + repSpeedVal + 'x';
    const replayBody =
      '<div class="grid-3">' +
        '<label class="field">Replay lead (s)<input type="number" id="setReplayLead" step="0.5" min="0.5" max="10" value="' + esc(s.replayLeadSec ?? 2.5) + '" /></label>' +
        '<label class="field">Replay tail (s)<input type="number" id="setReplayTail" step="0.5" min="0.5" max="10" value="' + esc(s.replayTailSec ?? 1.5) + '" /></label>' +
        '<label class="field">Replay speed<select id="setReplaySpeed">' + repSpeedOpts + '</select></label>' +
      '</div>' +
      '<div class="grid-2">' +
        '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setReplayBadge" ' + (s.replayBadge !== false ? 'checked' : '') + ' /> Show subtle REPLAY badge during slow-mo</label>' +
        '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setReplayStinger" ' + (s.replayStinger !== false ? 'checked' : '') + ' /> Play broadcast whoosh entering replay</label>' +
      '</div>';

    const hornSummary = (s.sirenEnabled !== false ? 'On' : 'Off') + ' · ' + (s.sirenFile ? 'Custom file' : 'Built-in horn') + ' · ' + Math.round(Number(s.sirenVolume ?? 0.55) * 100) + '%';
    const hornBody =
      '<div class="grid-2">' +
        '<label class="field">Custom horn file path (optional)<input type="text" id="setSirenFile" value="' + esc(s.sirenFile || '') + '" placeholder="Leave empty for built-in arena horn" /></label>' +
        '<label class="field">Horn volume<input type="number" id="setSirenVol" step="0.05" min="0.05" max="1.5" value="' + esc(s.sirenVolume ?? 0.55) + '" /></label>' +
      '</div>' +
      (!localOnly
        ? '<div class="grid-2">' +
            '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setHornSmartDuck" ' + (s.hornSmartDuck !== false ? 'checked' : '') + ' /> Smart-duck goal horn under commentary call</label>' +
            '<label class="field">Rink audio ducking (0.05–1.0)<input type="number" id="setRinkDuck" step="0.05" min="0.05" max="1" value="' + esc(s.rinkAudioDuck ?? 0.28) + '" /></label>' +
          '</div>'
        : '');

    const includeBookends = typeof s.includeBookendClips === 'boolean' ? s.includeBookendClips : !localOnly;
    const timingSummary = (includeBookends ? 'Intro/Outro on · ' : 'Moments only · ') + 'Lead ' + (s.clipLeadSec ?? 8) + 's · Tail ' + (s.clipTailSec ?? 5) + 's · ' + (s.transitionSec ?? 0.6) + 's fade';
    const timingBody =
      '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setIncludeBookends" ' + (includeBookends ? 'checked' : '') + ' /> Include intro, period-end &amp; outro clips</label>' +
      '<div class="grid-3">' +
        '<label class="field">Default lead (s)<input type="number" id="setDefLead" min="2" max="25" value="' + esc(s.clipLeadSec ?? 8) + '" /></label>' +
        '<label class="field">Default tail (s)<input type="number" id="setDefTail" min="1" max="20" value="' + esc(s.clipTailSec ?? 5) + '" /></label>' +
        '<label class="field">Crossfade (s)<input type="number" id="setTransitionSec" step="0.1" min="0" max="2" value="' + esc(s.transitionSec ?? 0.6) + '" /></label>' +
      '</div>' +
      (includeBookends
        ? '<div class="grid-3">' +
            '<label class="field">Intro min (s)<input type="number" id="setIntroSec" min="4" max="45" value="' + esc(s.introClipSec ?? 12) + '" /></label>' +
            '<label class="field">Period end clip min (s)<input type="number" id="setIntermissionSec" min="3" max="35" value="' + esc(s.intermissionCardSec ?? 8) + '" /></label>' +
            '<label class="field">Outro min (s)<input type="number" id="setOutroSec" min="4" max="45" value="' + esc(s.outroClipSec ?? 10) + '" /></label>' +
          '</div>'
        : '') +
      (!localOnly ? '<div class="sub">Clips automatically extend past minimum lengths whenever spoken commentary is longer so audio never cuts off.</div>' : '');

    host.innerHTML =
      '<div class="grid-2">' +
        '<label class="field">Our Team (receives goal horn)<select id="setOurTeam">' + ourOpts + '</select></label>' +
        '<div class="row" style="align-items:flex-end"><button type="button" id="btnApplyTeamSiren">Apply Horn to Our Team Goals</button></div>' +
      '</div>' +
      '<div class="stack" style="gap:8px;padding:10px 12px;border:1px solid var(--hairline);border-radius:10px;background:var(--deep)">' +
        '<div class="row-between">' +
          '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setSirenEnabled" ' + (s.sirenEnabled !== false ? 'checked' : '') + ' /> Play goal horn for our team&apos;s goals</label>' +
          '<button type="button" class="sm" id="btnTestHorn">Test Goal Horn</button>' +
        '</div>' +
        '<audio id="hornPreviewAudio" controls style="width:100%;display:none"></audio>' +
        '<div class="row-between">' +
          '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setGraphics" ' + (s.broadcastGraphics ? 'checked' : '') + ' /> Broadcast graphics · player, score and period</label>' +
        '</div><div class="row-between">' +
          '<label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="setReplayEnabled" ' + (s.replayEnabled !== false ? 'checked' : '') + ' /> Slow-motion replay on goals by default</label>' +
          '<button type="button" class="sm" id="btnApplyGoalReplay">Apply Replay to All Goals</button>' +
        '</div>' +
      '</div>' +
      (!localOnly
        ? '<label class="field">Pre-game standings &amp; storyline (used by commentators in intro)' +
            '<textarea id="setIntroContext" rows="3" placeholder="e.g. Sk8Balls sit 1st overall (5-0 in last 5); Kodiaks sit 12th (2-3 in last 5)...">' + esc(project.introContext || '') + '</textarea>' +
          '</label>' +
          '<div class="row"><button type="button" class="sm" id="btnFetchStandings">Auto-fetch standings from league</button></div>'
        : '') +
      (!localOnly ? commentaryOptions(s) : '') +
      (!localOnly ? renderAccordion('ai', 'AI Booth &amp; Voices', aiSummary, aiBody) : '') +
      renderAccordion('replay', 'Slow-Mo Replay Settings', replaySummary, replayBody) +
      renderAccordion('audio', localOnly ? 'Goal Horn Settings' : 'Goal Horn &amp; Audio Mix', hornSummary, hornBody) +
      renderAccordion('timing', 'Clip Timing &amp; Transitions', timingSummary, timingBody) +
      '<div class="row-between" style="margin-top:4px">' +
        '<button type="button" id="btnSaveSetup" class="primary">Save Settings &amp; Moments</button>' +
        '<button type="button" id="btnNextStep" class="accent">' + (localOnly ? 'Proceed to Render &amp; Watch &rarr;' : 'Next: Commentary Script &rarr;') + '</button>' +
      '</div>';

    host.querySelectorAll('input, textarea').forEach(el => el.addEventListener('input', () => setDirty(true)));
    host.querySelectorAll('input, select, textarea').forEach((el) => el.addEventListener('change', () => {
      syncInputsToProject();
      setDirty(true);
      if (['setVoiceProvider','setAnalyzeClips'].includes(el.id)) renderTabBody();
      if (['setPbpVoice','setColorVoice','setCommMode','setTtsModel','setPersonality'].includes(el.id)) {
        segmentPreviewUrls = {};
        const sample = document.getElementById('boothSample');
        if (sample) { sample.pause(); sample.hidden = true; }
      }
      if (el.id === 'setPersonality') {
        s.personality = el.value;
        s.playByPlayVoice = BOOT.personalities[el.value][2];
        s.colorVoice = BOOT.personalities[el.value][3];
        renderTabBody();
      }
      if (el.id === 'setCommMode' || el.id === 'setIncludeBookends') renderTabBody();
    }));
    document.getElementById('btnApplyTeamSiren').addEventListener('click', () => {
      syncInputsToProject();
      const target = String(project.ourTeam || '').trim().toLowerCase();
      for (const m of project.moments || []) {
        if (m.type === 'goal') m.siren = Boolean(target && String(m.team || '').trim().toLowerCase() === target);
      }
      setDirty(true);
      renderMomentsList();
      showNotice('Updated goal horn flags for ' + (project.ourTeam || 'selected team'), 'ok');
    });
    document.getElementById('btnApplyGoalReplay').addEventListener('click', () => {
      syncInputsToProject();
      const enabled = Boolean(project.settings?.replayEnabled !== false);
      for (const m of project.moments || []) {
        if (m.type === 'goal') m.replay = enabled;
      }
      setDirty(true);
      renderMomentsList();
      showNotice((enabled ? 'Enabled' : 'Disabled') + ' slow-mo replay on all goals', 'ok');
    });
    document.getElementById('btnAudition')?.addEventListener('click', async e => {
      syncInputsToProject();
      const btn = e.currentTarget;
      const audio = document.getElementById('boothSample');
      btn.disabled = true;
      try {
        const lines = [{ speaker: 'PlayByPlay', text: 'Back to the point, through traffic, he shoots, he scores!', style: 'rising excitement, emphatic finish' }];
        if (s.commentaryMode === 'duo') lines.push({ speaker: 'Color', text: 'Watch the screen out front. The goalie never saw that puck.', style: 'warm, conversational' });
        const data = await apiPost(hlApi + 'preview-audio', { settings: s, segment: { lines } });
        audio.src = data.audioUrl;
        audio.hidden = false;
        if (audio.isConnected) audio.play().catch(() => {});
      } catch (err) { showNotice(err.message, 'err'); }
      finally { btn.disabled = false; }
    });
    document.getElementById('btnDesignVoices')?.addEventListener('click', e => withPendingButton('design-voices', e, async () => {
      syncInputsToProject();
      const previous = editVersion;
      showNotice('Designing custom voices for this booth...', '');
      const d = await apiPost(hlApi + 'design-voices', {
        personality: project.settings.personality,
        ttsModel: project.settings.ttsModel,
      });
      if (!d.voices) return;
      BOOT.designedVoices = d.voices;
      segmentPreviewUrls = {};
      syncInputsToProject();
      if (previous !== editVersion) {
        showNotice('Custom voices are ready to select in AI Booth & Voices.', 'ok');
      } else {
        if (d.voices.playByPlay?.id) project.settings.playByPlayVoice = d.voices.playByPlay.id;
        if (d.voices.color?.id) project.settings.colorVoice = d.voices.color.id;
        setDirty(true);
        showNotice('Custom voices selected. Save Project to keep them.', 'ok');
      }
      if (activeTab === 'setup') renderTabBody();
    }));
    document.getElementById('btnFetchStandings')?.addEventListener('click', e => withPendingButton('standings', e, async () => {
      syncInputsToProject();
      const previous = { context: project.introContext, ourTeam: project.ourTeam };
      showNotice('Fetching standings from league site...', '');
      const d = await apiPost(hlApi + 'standings', {
        ourTeam: project.ourTeam,
        awayTeam: project.awayTeam,
        homeTeam: project.homeTeam,
      });
      syncInputsToProject();
      if (!d.summaryText) {
        showNotice('Standings are unavailable. Enter pre-game notes in Setup.', 'warn');
        return;
      }
      if (project.introContext !== previous.context || project.ourTeam !== previous.ourTeam) {
        showNotice('Setup changed during the standings lookup. Your edits were kept.', 'warn');
        return;
      }
      project.introContext = d.summaryText;
      const context = document.getElementById('setIntroContext');
      if (context) context.value = d.summaryText;
      setDirty(true);
      const msg = d.isHistorical && d.asOfDate
        ? 'Pre-game standings entering ' + d.asOfDate + ' loaded. Save Project to keep them.'
        : 'Current standings loaded. Review them for this game date and save the project.';
      showNotice(msg, 'ok');
    }));
    document.getElementById('btnTestHorn').addEventListener('click', e => withPendingButton('horn', e, async () => {
      syncInputsToProject();
      const sirenFile = project.settings.sirenFile || '';
      const d = await apiPost(hlApi + 'horn', { sirenFile });
      const audio = document.getElementById('hornPreviewAudio');
      if (!audio || (project.settings.sirenFile || '') !== sirenFile) return;
      audio.style.display = 'block';
      audio.src = d.audioUrl;
      audio.play().catch(() => {});
    }));
    document.getElementById('btnSaveSetup').addEventListener('click', saveProject);
    document.getElementById('btnNextStep').addEventListener('click', () => {
      syncInputsToProject();
      activeTab = isLocalOnlyMode() ? 'render' : 'script';
      renderWorkflowChrome();
      renderTabBody();
    });
    return;
  }

  if (activeTab === 'script') {
    const segs = Array.isArray(project.script?.segments) ? project.script.segments : [];
    const cardsHtml = segs.length === 0
      ? '<div class="notice">No commentary script generated yet. Click <strong>Generate Script with AI</strong> to write play-by-play and period analysis from your moments.</div>'
      : segs.map((seg, sIdx) => {
          const previewUrl = segmentPreviewUrls[seg.id] || '';
          const linesHtml = (seg.lines || []).map((l, lIdx) =>
            '<div class="line-row" data-lidx="' + lIdx + '">' +
              '<div class="row-between">' +
                '<div class="row">' +
                  '<select class="l-spk" style="width:140px">' +
                    '<option value="PlayByPlay"' + (l.speaker !== 'Color' ? ' selected' : '') + '>Play-by-Play</option>' +
                    '<option value="Color"' + (l.speaker === 'Color' ? ' selected' : '') + '>Color Analyst</option>' +
                  '</select>' +
                  '<input type="text" class="l-style" style="width:240px" value="' + esc(l.style || '') + '" placeholder="Tone / style (e.g. excited goal call)" />' +
                '</div>' +
                '<button type="button" class="sm danger l-del">Remove</button>' +
              '</div>' +
              '<textarea class="l-text" rows="2">' + esc(l.text || '') + '</textarea>' +
            '</div>'
          ).join('');
          return '<div class="script-card" data-sidx="' + sIdx + '">' +
            '<div class="row-between">' +
              '<div class="row"><strong class="mono" style="font-size:12px">' + esc(seg.id) + '</strong><span class="sub">' + esc(seg.title || '') + '</span></div>' +
              '<div class="row">' +
                '<button type="button" class="sm s-clip" ' + (activeJob ? 'disabled' : '') + '>Preview clip</button>' +
                '<button type="button" class="sm s-preview" ' + (voiceOff ? 'disabled title="Voiceover is off in Setup"' : !BOOT.geminiTtsConfigured ? 'disabled title="Configure Google AI Studio API key in Settings for TTS"' : '') + '>Preview Audio</button>' +
                '<button type="button" class="sm s-add-line">+ Line</button>' +
              '</div>' +
            '</div>' +
            linesHtml +
            '<div class="row" style="gap:8px">' +
              '<input type="text" class="s-rewrite-hint" style="flex:1" placeholder="Optional AI rewrite hint (e.g. mention breakaway, shorter call)" />' +
              '<button type="button" class="sm s-rewrite" ' + (!canWrite ? 'disabled title="Configure an AI provider in Studio Settings"' : '') + '>Rewrite with AI</button>' +
            '</div>' +
            (previewUrl ? '<audio controls src="' + esc(previewUrl) + '" style="width:100%;height:32px"></audio>' : '') +
          '</div>';
        }).join('');

    host.innerHTML =
      (!canWrite ? '<div class="notice warn">Configure an AI provider in Studio Settings to generate or rewrite scripts.</div>' : '') +
      '<div class="row-between">' +
        '<button type="button" id="btnGenScript" class="accent" ' + (!canWrite ? 'disabled' : '') + '>Generate Script with AI</button>' +
        '<button type="button" id="btnSaveScript" class="primary">Save Script</button>' +
      '</div>' +
      '<div id="scriptCardsHost" class="stack">' + cardsHtml + '</div>';

    document.getElementById('btnGenScript').addEventListener('click', generateScript);
    document.getElementById('btnSaveScript').addEventListener('click', saveProject);

    host.querySelectorAll('.script-card').forEach((card) => {
      const sIdx = Number(card.dataset.sidx);
      const seg = project.script.segments[sIdx];
      card.querySelector('.s-clip').onclick = () => previewClip(seg.id);
      card.querySelector('.s-add-line').addEventListener('click', () => {
        seg.lines = seg.lines || [];
        seg.lines.push({ speaker: 'PlayByPlay', style: 'energetic broadcast call', text: '' });
        setDirty(true);
        renderTabBody();
      });
      card.querySelector('.s-preview').addEventListener('click', e => withPendingButton('tts-preview', e, async () => {
        const previous = editVersion;
        showNotice('Synthesizing audio preview for ' + seg.id + '...', '');
        const d = await apiPost(hlApi + 'preview-audio', { segment: seg, settings: project.settings });
        if (previous !== editVersion || !d.audioUrl || activeTab !== 'script') return;
        segmentPreviewUrls[seg.id] = d.audioUrl + '?t=' + Date.now();
        showNotice('Audio preview ready (' + (d.durationSec || 0) + 's)', 'ok');
        renderTabBody();
      }));
      card.querySelector('.s-rewrite')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const hintEl = card.querySelector('.s-rewrite-hint');
        const instruction = hintEl ? hintEl.value.trim() : '';
        try {
          btn.disabled = true;
          showNotice('Rewriting ' + seg.id + ' with AI...', '');
          const d = await requestScript('rewrite-segment', {
            project,
            segmentId: seg.id,
            instruction,
          });
          if (d.segment) {
            if (d.project) project = d.project;
            else project.script.segments[sIdx] = d.segment;
            delete segmentPreviewUrls[seg.id];
            renderMomentsList();
            setDirty(false);
            renderTabBody();
            showNotice('Rewrote ' + seg.id + ' with AI' + (d.usedVideoAnalysis ? ' (watched video clip)' : ''), 'ok');
          }
        } catch (err) {
          showNotice(err.message, 'err');
        } finally {
          btn.disabled = false;
        }
      });
      card.querySelectorAll('.line-row').forEach((row) => {
        const lIdx = Number(row.dataset.lidx);
        const line = seg.lines[lIdx];
        row.addEventListener('input', () => {
          delete segmentPreviewUrls[seg.id];
          card.querySelector('audio')?.remove();
        });
        row.querySelector('.l-spk').addEventListener('change', (e) => { line.speaker = e.target.value; setDirty(true); });
        row.querySelector('.l-style').addEventListener('input', (e) => { line.style = e.target.value; setDirty(true); });
        row.querySelector('.l-text').addEventListener('input', (e) => { line.text = e.target.value; setDirty(true); });
        row.querySelector('.l-del').addEventListener('click', () => { seg.lines.splice(lIdx, 1); setDirty(true); renderTabBody(); });
      });
    });
    return;
  }

  // Render & Watch tab
  const moments = (project.moments || []).filter((m) => m.included !== false);
  const segCount = (project.script?.segments || []).length;
  const statsHtml = localOnly
    ? '<div class="grid-2">' +
        '<div class="card" style="padding:12px"><div class="sub">Included moments</div><div class="mono" style="font-size:20px;margin-top:4px">' + moments.length + '</div></div>' +
        '<div class="card" style="padding:12px"><div class="sub">Mode</div><div style="font-size:14px;margin-top:6px">Local Only (Rink Audio + Horn)</div></div>' +
      '</div>'
    : '<div class="grid-3">' +
        '<div class="card" style="padding:12px"><div class="sub">Included moments</div><div class="mono" style="font-size:20px;margin-top:4px">' + moments.length + '</div></div>' +
        '<div class="card" style="padding:12px"><div class="sub">Script segments</div><div class="mono" style="font-size:20px;margin-top:4px">' + segCount + '</div></div>' +
        '<div class="card" style="padding:12px"><div class="sub">AI voiceover</div><div style="font-size:14px;margin-top:6px">' + (voiceOff ? 'Off · Rink audio' : BOOT.geminiTtsConfigured ? 'Gemini 3.8 TTS ready' : 'Missing Google AI key') + '</div></div>' +
      '</div>';

  host.innerHTML =
    statsHtml +
    (!localOnly && !voiceOff && !BOOT.geminiTtsConfigured
      ? '<div class="notice warn">Google AI Studio API key is not configured — set <strong>Voiceover</strong> to Off in Setup or add a key in Studio Settings.</div>'
      : '') +
    '<div class="row-between" style="gap:12px">' +
      '<label class="field" style="min-width:190px">Output resolution' +
        '<select id="setUpscale">' +
          '<option value=""' + (!s.upscale ? ' selected' : '') + '>Original resolution</option>' +
          '<option value="1080p"' + (s.upscale === '1080p' ? ' selected' : '') + '>1080p</option>' +
          '<option value="1440p"' + (s.upscale === '1440p' ? ' selected' : '') + '>1440p</option>' +
          '<option value="4k"' + (s.upscale === '4k' ? ' selected' : '') + '>4K</option>' +
        '</select>' +
      '</label>' +
      '<div class="row" style="align-items:flex-end;margin-left:auto">' +
        '<span class="sub">' + (localOnly || voiceOff ? 'Local FFmpeg render (no AI calls)' : 'FFmpeg + Gemini TTS in background') + '</span>' +
        '<button type="button" id="btnRenderHighlights" class="accent" ' + (activeJob ? 'disabled' : '') + '>Render Highlight Video</button>' +
      '</div>' +
    '</div>' +
    (activeJob
      ? '<div class="notice">Rendering highlight video... The updated preview will appear here once finished.</div>'
      : BOOT.hasHighlightsVideo
        ? '<div class="stack" style="margin-top:6px">' +
            '<div class="row-between"><strong>Latest Highlight Video' + (BOOT.highlightsVideoSizeMb > 0 ? ' (' + BOOT.highlightsVideoSizeMb + ' MB)' : '') + '</strong><div class="row"><button type="button" class="sm" id="btnRevealHighlight">Show in folder</button><a class="btn sm accent" href="/#/game/' + encodeURIComponent(BOOT.id) + '/upload/highlights">Share on YouTube &rarr;</a></div></div>' +
            '<video id="highlightPreviewVideo" class="player" controls preload="metadata" src="' + esc(BOOT.highlightsVideoUrl) + '&t=' + highlightsVideoVersion + '"></video>' +
          '</div>' +
          (BOOT.highlightsChaptersText
            ? '<div class="stack" style="margin-top:10px">' +
                '<div class="row-between"><strong>YouTube Chapters</strong><button type="button" class="sm" id="btnCopyChapters">Copy Chapters</button></div>' +
                '<textarea id="hlChaptersText" rows="5" readonly class="mono" style="font-size:12px">' + esc(BOOT.highlightsChaptersText) + '</textarea>' +
              '</div>'
            : '')
        : '<div class="notice">No rendered highlight video yet. Click <strong>Render Highlight Video</strong> when your moments and script are ready.</div>') +
    (!activeJob && Array.isArray(BOOT.shorts) && BOOT.shorts.length > 0
      ? '<div class="stack" style="margin-top:14px">' +
          '<strong>9:16 Vertical Shorts / Reels (' + BOOT.shorts.length + ')</strong>' +
          '<div class="grid-2">' +
            BOOT.shorts.map((sh) =>
              '<div class="card stack" style="padding:10px">' +
                '<div class="row-between">' +
                  '<strong class="mono" style="font-size:12px">' + esc(sh.momentId) + ' (' + esc(sh.sizeMb) + ' MB)</strong>' +
                  '<button type="button" class="sm sh-reveal" data-fn="' + esc(sh.filename) + '">Show in folder</button>' +
                '</div>' +
                '<video class="player short-preview-video" controls preload="metadata" style="max-height:360px" src="' + esc(sh.url) + '?t=' + highlightsVideoVersion + '"></video>' +
              '</div>'
            ).join('') +
          '</div>' +
        '</div>'
      : '');

  document.getElementById('setUpscale')?.addEventListener('change', () => { syncInputsToProject(); setDirty(true); });
  document.getElementById('btnRenderHighlights').addEventListener('click', startRender);
  document.getElementById('btnRevealHighlight')?.addEventListener('click', async () => {
    try {
      await apiPost('/api/games/' + encodeURIComponent(BOOT.id) + '/highlights/reveal', {});
    } catch (err) {
      showNotice(err.message, 'err');
    }
  });
  document.getElementById('btnCopyChapters')?.addEventListener('click', async () => {
    const text = document.getElementById('hlChaptersText')?.value || '';
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      showNotice('Copied highlight reel YouTube chapters to clipboard.', 'ok');
    } catch {
      showNotice('Could not access clipboard; select and copy the chapters manually.', 'warn');
    }
  });
  host.querySelectorAll('.sh-reveal').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiPost('/api/games/' + encodeURIComponent(BOOT.id) + '/highlights/short/reveal', { filename: btn.dataset.fn });
      } catch (err) {
        showNotice(err.message, 'err');
      }
    });
  });
}

async function saveProject() {
  if (saving || pendingRender) return;
  syncInputsToProject();
  const version = editVersion;
  saving = true;
  try {
    const d = await apiPost('/api/games/' + encodeURIComponent(BOOT.id) + '/highlights', { project });
    if (version !== editVersion) {
      showNotice('Saved the previous version. Newer edits are still unsaved.', 'warn');
      return;
    }
    if (d.project) project = d.project;
    setDirty(false);
    showNotice('Saved highlights project.', 'ok');
    renderWorkflowChrome();
    renderMomentsList();
    renderTabBody();
  } catch (err) {
    showNotice(err.message, 'err');
  } finally {
    saving = false;
  }
}

async function generateScript() {
  try {
    syncInputsToProject();
    if (project.script?.segments?.length && !confirm('Replace the entire script, including manual edits? Use Rewrite with AI on a single segment to keep the rest.')) return;
    showNotice('Preparing commentary…', '');
    const d = await requestScript('script', { project });
    if (d.project) project = d.project;
    setDirty(false);
    segmentPreviewUrls = {};
    renderMomentsList();
    const clipInfo = d.script?.usedVideoAnalysis ? ' · analyzed ' + (d.script.analyzedClipsCount || 0) + ' video clips' : '';
    showNotice('Generated commentary script (' + (project.script?.segments?.length || 0) + ' segments' + clipInfo + ').', 'ok');
    renderTabBody();
  } catch (err) {
    showNotice(err.message, 'err');
  }
}

function exportVerticalShort(momentId) {
  return submitHighlightRender('short', momentId);
}

function startRender() {
  return submitHighlightRender('render');
}

async function submitHighlightRender(action, momentId) {
  if (pendingRender || activeJob || saving) return;
  pendingRender = true;
  try {
    syncInputsToProject();
    const version = editVersion;
    if (!await checkCommentary(momentId) || version !== editVersion) return;
    const d = await apiPost(hlApi + action, { project, momentId });
    syncInputsToProject();
    if (version === editVersion) setDirty(false);
    if (d.job) {
      activeJob = d.job;
      activeTab = 'render';
      renderWorkflowChrome();
      renderJobBanner();
      renderMomentsList();
      renderTabBody();
    }
  } catch (err) {
    showNotice(err.message, 'err');
  } finally {
    pendingRender = false;
  }
}

function renderJobBanner() {
  const host = document.getElementById('jobBannerHost');
  if (!activeJob) { host.innerHTML = ''; return; }
  const pct = activeJob.pct != null ? Math.max(0, Math.min(100, Number(activeJob.pct))) : 10;
  const logs = (activeJob.logs || []).slice(-6).join('\\n');
  host.innerHTML = '<div class="card">' +
    '<div class="row-between">' +
      '<div><strong>' + esc(activeJob.label || 'Rendering highlights') + '</strong> <span class="sub mono">' + esc(activeJob.phase || '') + '</span></div>' +
      '<div class="row"><span class="mono sub">' + pct + '%</span>' +
      (activeJob.status === 'running' ? '<button type="button" class="sm danger" id="btnCancelJob">Cancel</button>' : '') +
      '</div>' +
    '</div>' +
    '<div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
    (activeJob.detail ? '<div class="sub mono" style="margin-top:6px">' + esc(activeJob.detail) + '</div>' : '') +
    (logs ? '<div class="log-box" style="margin-top:8px">' + esc(logs) + '</div>' : '') +
  '</div>';
  document.getElementById('btnCancelJob')?.addEventListener('click', () => {
    apiPost('/api/jobs/' + encodeURIComponent(activeJob.id) + '/cancel', {}).catch(() => {});
  });
}

document.getElementById('btnSaveAll').addEventListener('click', () => saveProject().catch((e) => showNotice(e.message, 'err')));
document.getElementById('btnSeekBack5').addEventListener('click', () => seekVideo((video.currentTime || 0) - 5));
document.getElementById('btnSeekBack1').addEventListener('click', () => seekVideo((video.currentTime || 0) - 1));
document.getElementById('btnSeekFwd1').addEventListener('click', () => seekVideo((video.currentTime || 0) + 1));
document.getElementById('btnSeekFwd5').addEventListener('click', () => seekVideo((video.currentTime || 0) + 5));
document.getElementById('btnPlayToggle').addEventListener('click', () => {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
});

document.getElementById('timelineStrip').addEventListener('click', (e) => {
  const markerSeek = e.target?.dataset?.seek;
  if (markerSeek !== undefined) {
    seekVideo(Math.max(0, Number(markerSeek) - 3));
    return;
  }
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const dur = Number(video.duration) || BOOT.duration || 1;
  seekVideo(ratio * dur);
});

document.getElementById('btnAddMoment').addEventListener('click', () => {
  const rawTime = Number(gameTime(video.currentTime || 0).toFixed(1));
  const type = document.getElementById('newMomentType').value || 'save';
  const team = document.getElementById('newMomentTeam').value || '';
  const player = document.getElementById('newMomentPlayer').value.trim();
  const note = document.getElementById('newMomentNote').value.trim();
  const siren = document.getElementById('newMomentSiren').checked;
  const replay = document.getElementById('newMomentReplay').checked;
  let period = 1;
  (BOOT.segments || []).forEach((s, idx) => {
    if (rawTime >= Number(s.start) - 2 && rawTime <= Number(s.end) + 2) period = idx + 1;
  });
  project.moments = project.moments || [];
  project.moments.push({
    id: 'm-' + Date.now().toString(36),
    source: 'manual',
    type,
    included: true,
    rawTime,
    period,
    team,
    player,
    note,
    leadSec: project.settings?.clipLeadSec || 8,
    tailSec: project.settings?.clipTailSec || 5,
    commOffsetSec: type === 'goal' ? (project.settings?.defaultGoalCommOffsetSec ?? -1.5) : (project.settings?.defaultMomentCommOffsetSec ?? -0.5),
    siren,
    replay,
  });
  project.moments.sort((a, b) => Number(a.rawTime) - Number(b.rawTime));
  document.getElementById('newMomentNote').value = '';
  document.getElementById('newMomentPlayer').value = '';
  document.getElementById('newMomentSiren').checked = false;
  document.getElementById('newMomentReplay').checked = false;
  setDirty(true);
  renderMomentsList();
});

document.getElementById('btnSelectAllMoments').addEventListener('click', () => {
  (project.moments || []).forEach((m) => { m.included = true; });
  setDirty(true);
  renderMomentsList();
});

document.getElementById('btnGoalsOnlyMoments').addEventListener('click', () => {
  (project.moments || []).forEach((m) => { m.included = m.type === 'goal'; });
  setDirty(true);
  renderMomentsList();
});

video.addEventListener('loadedmetadata', renderTimelineStrip);
video.addEventListener('timeupdate', () => {
  const cur = Number(video.currentTime) || 0;
  const dur = Number(video.duration) || BOOT.duration || 0;
  document.getElementById('videoClockReadout').textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
  document.getElementById('addAtTimeLabel').textContent = '@ ' + fmtTime(cur);
  const ph = document.getElementById('stripPlayhead');
  if (ph && dur > 0) ph.style.left = Math.max(0, Math.min(100, (cur / dur) * 100)).toFixed(2) + '%';
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'video' || tag === 'button') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    seekVideo((video.currentTime || 0) - 1);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    seekVideo((video.currentTime || 0) + 1);
  }
});

if (typeof EventSource === 'function') {
  const es = new EventSource('/api/events');
  es.addEventListener('state', (ev) => {
    const st = JSON.parse(ev.data || '{}');
    const job = st.activeJob?.gameId === BOOT.id && st.activeJob?.type === 'highlights' ? st.activeJob : null;
    if (job?.id === activeJob?.id) return;
    syncInputsToProject();
    activeJob = job;
    renderJobBanner();
    renderMomentsList();
    renderTabBody();
  });
  es.addEventListener('job-started', (ev) => {
    const j = JSON.parse(ev.data || '{}');
    if (j.gameId === BOOT.id && j.type === 'highlights') {
      syncInputsToProject();
      activeJob = j;
      renderJobBanner();
      renderMomentsList();
      renderTabBody();
    }
  });
  es.addEventListener('job-progress', (ev) => {
    const p = JSON.parse(ev.data || '{}');
    if (activeJob && activeJob.id === p.jobId) {
      Object.assign(activeJob, p);
      renderJobBanner();
    }
  });
  es.addEventListener('job-log', (ev) => {
    const l = JSON.parse(ev.data || '{}');
    if (activeJob && activeJob.id === l.jobId) {
      activeJob.logs = activeJob.logs || [];
      activeJob.logs.push(l.line);
      if (activeJob.logs.length > 50) activeJob.logs.shift();
      renderJobBanner();
    }
  });
  es.addEventListener('job-finished', (ev) => {
    const j = JSON.parse(ev.data || '{}');
    if (j.gameId === BOOT.id && j.type === 'highlights' && (!activeJob || activeJob.id === j.id)) {
      syncInputsToProject();
      activeJob = null;
      renderJobBanner();
      if (j.status === 'succeeded') {
        if (j.label?.startsWith('Clip preview')) {
          const player = document.getElementById('clipPlayer');
          video.pause();
          player.hidden = false;
          player.src = hlApi + 'preview?v=' + Date.now();
          player.scrollIntoView({ block: 'center' });
          player.play().catch(() => {});
          showNotice('Clip preview ready. The full reel is unchanged.', 'ok');
          renderMomentsList();
          renderTabBody();
          return;
        }
        const isShort = j.label?.startsWith('Exporting 9:16 Short');
        if (!isShort) BOOT.hasHighlightsVideo = true;
        highlightsVideoVersion = Date.now();
        showNotice(isShort ? 'Vertical short exported.' : 'Highlight render complete!', 'ok');
        activeTab = 'render';
        renderWorkflowChrome();
        fetch('/api/games/' + encodeURIComponent(BOOT.id) + '/highlights')
          .then((r) => (r.ok ? r.json() : null))
          .then((info) => {
            if (info && typeof info.hasHighlightsVideo === 'boolean') {
              BOOT.hasHighlightsVideo = info.hasHighlightsVideo;
              BOOT.highlightsVideoSizeMb = Number(info.highlightsVideoSizeMb) || 0;
              if (typeof info.highlightsChaptersText === 'string') BOOT.highlightsChaptersText = info.highlightsChaptersText;
              if (Array.isArray(info.shorts)) BOOT.shorts = info.shorts;
            }
          })
          .catch(() => {})
          .finally(() => {
            syncInputsToProject();
            renderMomentsList();
            renderTabBody();
          });
        return;
      } else if (j.status === 'failed') {
        showNotice('Highlight render failed: ' + (j.error || 'unknown error'), 'err');
      }
      renderMomentsList();
      renderTabBody();
    }
  });
}

window.addEventListener('beforeunload', e => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});
populateAddMomentForm();
renderWorkflowChrome();
renderMomentsList();
renderTabBody();
</script>
</body>
</html>`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
