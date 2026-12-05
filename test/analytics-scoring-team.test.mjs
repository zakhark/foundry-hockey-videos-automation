import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildAnalyticsV1,
  hydrateGoalsFromV1,
  resolveEffectiveGoalTeam,
} from '../src/analytics.mjs';
import { createAnalyticsUiHandler } from '../src/analytics-ui.mjs';

test('resolveEffectiveGoalTeam applies annotation scoringSide override and suppresses stale official summary', () => {
  const goal = { scoringSide: 'left', team: 'Whalers', score: '1-0', scorer: 'Alice' };
  const boxscore = {
    home: { teamName: 'Whalers', skaters: [] },
    away: { teamName: 'Sk8Balls', skaters: [] },
  };
  const summaryItem = { scorer: 'Alice', jersey: '10' };

  const unchanged = resolveEffectiveGoalTeam(goal, {}, boxscore, summaryItem);
  assert.deepEqual(unchanged, {
    scoringSide: 'left',
    team: 'Whalers',
    isHome: true,
    teamOverridden: false,
    summaryItem,
  });

  const overridden = resolveEffectiveGoalTeam(goal, { scoringSide: 'right' }, boxscore, summaryItem);
  assert.deepEqual(overridden, {
    scoringSide: 'right',
    team: 'Sk8Balls',
    isHome: false,
    teamOverridden: true,
    summaryItem: null,
  });
});

test('buildAnalyticsV1 and hydrateGoalsFromV1 preserve overridden scoring team round-trip', () => {
  const report = {
    game: {
      id: '110406',
      date: '2026-11-20',
      teams: 'Sk8Balls vs Whalers',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    },
    boxscore: {
      away: { teamName: 'Sk8Balls', skaters: [] },
      home: { teamName: 'Whalers', skaters: [] },
    },
    goals: [
      {
        goalNum: 1,
        period: 1,
        score: '0-1',
        scoringSide: 'right',
        team: 'Sk8Balls',
        editedTime: 120,
        scorer: { jersey: '99', name: 'Bob' },
        primaryAssist: null,
        secondaryAssist: null,
        shotLocation: { x: 75, y: 10 },
        passOrigin: null,
        verified: true,
      },
    ],
  };

  const v1 = buildAnalyticsV1(report, {
    gameNumOverride: 88,
    ttsGameId: 88001,
    blackbearId: 110406,
    submittedByTeam: 'Sk8Balls',
    siteGame: { num: 88, ttsGameId: 88001, blackbearId: 110406, date: '2026-11-20', away: 'Sk8Balls', home: 'Whalers' },
  });
  assert.equal(v1.goals[0].team, 'Sk8Balls');

  // Original scoreboard metadata mistakenly credited Home (left / Whalers)
  const goalsMeta = [
    {
      goalNum: 1,
      period: 1,
      score: '0-1',
      scoringSide: 'left',
      team: 'Whalers',
      rawTime: 180,
      rawTimestamp: '03:00',
      editedTime: 120,
      editedTimestamp: '02:00',
    },
  ];
  const hydrated = hydrateGoalsFromV1(v1, goalsMeta);
  assert.equal(hydrated.length, 1);
  assert.equal(hydrated[0].scoringSide, 'right');
  assert.equal(hydrated[0].team, 'Sk8Balls');
  assert.equal(hydrated[0].attackingEnd, 'left');
  assert.equal(hydrated[0].scorer.name, 'Bob');

  // Unrecognized team name keeps scoreboard scoringSide and team consistent
  const unknownV1 = {
    ...v1,
    goals: [{ ...v1.goals[0], team: 'Unknown Alias' }],
  };
  const hydratedUnknown = hydrateGoalsFromV1(unknownV1, goalsMeta);
  assert.equal(hydratedUnknown[0].scoringSide, 'left');
  assert.equal(hydratedUnknown[0].team, 'Whalers');
});

function createAnalyticsUiDomSandbox(baseUrl) {
  const elements = new Map();
  const makeEl = (id, tag = 'div') => {
    const el = {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      children: [],
      options: [],
      style: {},
      dataset: {},
      classList: {
        classes: new Set(),
        toggle(c, force) {
          if (force === undefined) {
            if (this.classes.has(c)) this.classes.delete(c);
            else this.classes.add(c);
          } else if (force) this.classes.add(c);
          else this.classes.delete(c);
        },
        add(c) { this.classes.add(c); },
        remove(c) { this.classes.delete(c); },
      },
      listeners: {},
      addEventListener(type, fn) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      },
      dispatchEvent(ev) {
        const list = this.listeners[ev?.type] || [];
        for (const fn of list) fn({ ...ev, target: this });
      },
      appendChild(child) {
        this.children.push(child);
        if (child.tagName === 'OPTION') {
          this.options.push(child);
          if (this.options.length === 1 && !this.value) this.value = child.value;
        }
        return child;
      },
      play: async function play() { this.paused = false; },
      pause() { this.paused = true; },
      paused: true,
      remove() {},
      click() {
        this.dispatchEvent({ type: 'click' });
      },
      setAttribute() {},
      getAttribute() { return null; },
      setPointerCapture() {},
      createSVGPoint() {
        return {
          x: 0,
          y: 0,
          matrixTransform() { return { x: this.x, y: this.y }; },
        };
      },
      getScreenCTM() {
        return { inverse: () => ({}) };
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    };
    if (tag === 'select') {
      let inner = '';
      Object.defineProperty(el, 'innerHTML', {
        get: () => inner,
        set(v) {
          inner = String(v ?? '');
          if (inner === '') {
            el.children = [];
            el.options = [];
          }
        },
      });
    }
    return el;
  };

  const knownIds = [
    'btnTheme', 'progressPill', 'vid', 'vidOverlay', 'scrubRange', 'scrubTime',
    'btnPlay', 'btnMarkShot', 'btnMarkPass', 'btnClearPass', 'clickModeGroup',
    'netToggle', 'rinkViewGroup', 'pinModeGroup', 'chkLockPin', 'chkVerified',
    'btnVerifyAll', 'rinkSvg', 'metricsBar', 'selScoringTeam', 'selScorer',
    'selShotType', 'selShotZone', 'selA1', 'selA2', 'btnAnalyzeOne',
    'btnAnalyzeAll', 'btnNextGoal', 'txtDesc', 'aiReasonText', 'statusBar',
    'statusMsg', 'reportLinkWrap', 'txtYoutubeUrl', 'selAiModel', 'selAiMode',
    'selAiReasoning', 'txtGameNum', 'selSubmittedBy', 'btnExportV1',
    'btnSaveAnn', 'btnSaveReport', 'btnClose', 'doneOverlay', 'gameTitle',
    'gameSub', 'goalStrip', 'activeGoalHeader', 'calBadge', 'btnCalibrate',
    'btnResetCal', 'btnAutoCal', 'chkAutoPin', 'chkIceGrid', 'calCard',
    'calTitle', 'calPrompt', 'calSteps', 'calSkip', 'calCancel', 'aiDetails',
    'aiPill', 'lockPinLabel', 'videoToolsDetails', 'boardHint', 'btnJumpGoal',
    'btnClearClicks', 'btnCalibrateNet', 'btnCalUndo', 'btnCalReset', 'btnCalCancel',
    'calPanel', 'calStepLabel',
  ];
  for (const id of knownIds) {
    const tag = id.startsWith('sel') ? 'select' : id.startsWith('txt') ? 'input' : 'div';
    elements.set(id, makeEl(id, tag));
  }

  const docListeners = {};
  const sandbox = {
    URL: class MockUrl extends URL {
      static createObjectURL() { return 'blob:mock'; }
      static revokeObjectURL() {}
    },
    Blob: class MockBlob {
      constructor(parts) { this.text = parts.join(''); }
    },
    Event: class MockEvent {
      constructor(type) { this.type = type; }
    },
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    Error,
    RegExp,
    console,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    document: {
      documentElement: makeEl('html'),
      activeElement: null,
      body: makeEl('body'),
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
      },
      createElement(tag) {
        return makeEl('', tag);
      },
      querySelectorAll() {
        return [];
      },
      addEventListener(type, fn) {
        docListeners[type] = docListeners[type] || [];
        docListeners[type].push(fn);
      },
    },
    fetch: (input, init) => fetch(new URL(String(input), baseUrl).href, init),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return { sandbox, elements };
}

test('Analytics Validator UI allows changing scoring team, switches rosters, updates annotations, and saves', async (t) => {
  let savedReportPayload = null;
  let savedAnnotationsPayload = null;

  const { handleRequest } = createAnalyticsUiHandler({
    videoPath: 'downloads/110406.mp4',
    duration: 3600,
    plan: { date: '2026-11-20', teams: 'Sk8Balls vs Whalers', segments: [{ period: 1, start: 0, end: 1200 }] },
    meta: {
      date: '2026-11-20',
      teams: 'Sk8Balls vs Whalers',
      scoringSummary: [{ scorer: 'Alice', jersey: '10' }],
    },
    boxscore: {
      home: {
        teamName: 'Whalers',
        skaters: [
          { jersey: '10', name: 'Alice' },
          { jersey: '12', name: 'Carol' },
        ],
      },
      away: {
        teamName: 'Sk8Balls',
        skaters: [
          { jersey: '99', name: 'Bob' },
          { jersey: '24', name: 'Dan' },
        ],
      },
    },
    goalsMeta: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'left',
        team: 'Whalers',
        rawTime: 180,
        rawTimestamp: '03:00',
        editedTime: 180,
        editedTimestamp: '03:00',
        seekTime: 180,
        seekTimestamp: '03:00',
        officialScorer: 'Alice',
        officialJersey: '10',
      },
    ],
    outJsonPath: 'downloads/110406.analytics.json',
    outHtmlPath: 'downloads/110406.analytics.html',
    annotationsPath: 'downloads/110406.annotations.json',
    calibrationsPath: 'downloads/calibrations.json',
    onSaveAnnotations: async (ann) => {
      savedAnnotationsPayload = ann;
    },
    onSaveFinal: async (payload) => {
      savedReportPayload = payload;
      return { skippedGoals: 0, includedGoals: 1 };
    },
  });

  const server = http.createServer((req, res) => handleRequest(req, res, req.headers.host));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;
  const res = await fetch(baseUrl);
  assert.equal(res.status, 200);
  const html = await res.text();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in analytics UI HTML');
  assert.doesNotThrow(() => new Function(scriptMatch[1]));

  const { sandbox, elements } = createAnalyticsUiDomSandbox(baseUrl);
  vm.runInNewContext(scriptMatch[1], sandbox);

  const selTeam = elements.get('selScoringTeam');
  const selScorer = elements.get('selScorer');
  assert.equal(selTeam.value, 'left');
  assert.equal(selScorer.value, '10|Alice');
  assert.match(elements.get('activeGoalHeader').textContent, /Whalers/);
  assert.match(elements.get('goalStrip').innerHTML, /#2563eb/);

  // Flip scoring team to Away (Sk8Balls)
  selTeam.value = 'right';
  selTeam.dispatchEvent({ type: 'change' });

  assert.equal(selTeam.value, 'right');
  assert.equal(selScorer.value, '');
  assert.ok(selScorer.options.some((o) => o.value === '99|Bob'));
  assert.ok(!selScorer.options.some((o) => o.value === '10|Alice'));
  assert.match(elements.get('activeGoalHeader').textContent, /Sk8Balls/);
  assert.match(elements.get('goalStrip').innerHTML, /#ea580c/);
  assert.equal(elements.get('chkVerified').checked, true);

  // Pick a scorer from the new team's roster and save
  selScorer.value = '99|Bob';
  selScorer.dispatchEvent({ type: 'change' });

  elements.get('btnSaveAnn').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(savedAnnotationsPayload['1'].scoringSide, 'right');
  assert.equal(savedAnnotationsPayload['1'].team, 'Sk8Balls');

  elements.get('btnSaveReport').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(savedReportPayload.goals[0].scoringSide, 'right');
  assert.equal(savedReportPayload.goals[0].team, 'Sk8Balls');
  assert.equal(savedReportPayload.goals[0].scorer.name, 'Bob');
  assert.equal(savedReportPayload.goals[0].attackingEnd, 'left');

  // Switching back after saving report keeps the back-to-original override in annotations
  selTeam.value = 'left';
  selTeam.dispatchEvent({ type: 'change' });
  elements.get('btnSaveAnn').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(savedAnnotationsPayload['1'].scoringSide, 'left');
  assert.equal(savedAnnotationsPayload['1'].team, 'Whalers');
  assert.equal(selScorer.value, '10|Alice');
});

async function runUiSession(t, options = {}) {
  let savedReportPayload = null;
  let savedAnnotationsPayload = null;
  const { handleRequest } = createAnalyticsUiHandler({
    videoPath: 'downloads/110406.mp4',
    duration: 3600,
    plan: { date: '2026-11-20', teams: 'Sk8Balls vs Whalers', segments: [{ period: 1, start: 0, end: 1200 }] },
    meta: {
      date: '2026-11-20',
      teams: 'Sk8Balls vs Whalers',
      scoringSummary: [{ scorer: 'Alice', jersey: '10' }],
    },
    boxscore: {
      home: {
        teamName: 'Whalers',
        skaters: [
          { jersey: '10', name: 'Alice' },
          { jersey: '12', name: 'Carol' },
        ],
      },
      away: {
        teamName: 'Sk8Balls',
        skaters: [
          { jersey: '99', name: 'Bob' },
          { jersey: '24', name: 'Dan' },
        ],
      },
    },
    goalsMeta: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'left',
        team: 'Whalers',
        rawTime: 180,
        rawTimestamp: '03:00',
        editedTime: 180,
        editedTimestamp: '03:00',
        seekTime: 180,
        seekTimestamp: '03:00',
        officialScorer: 'Alice',
        officialJersey: '10',
      },
    ],
    outJsonPath: 'downloads/110406.analytics.json',
    outHtmlPath: 'downloads/110406.analytics.html',
    annotationsPath: 'downloads/110406.annotations.json',
    calibrationsPath: 'downloads/calibrations.json',
    onSaveAnnotations: async (ann) => {
      savedAnnotationsPayload = ann;
    },
    onSaveFinal: async (payload) => {
      savedReportPayload = payload;
      return { skippedGoals: 0, includedGoals: 1 };
    },
    ...options,
  });

  const server = http.createServer((req, res) => handleRequest(req, res, req.headers.host));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/`;
  const html = await (await fetch(baseUrl)).text();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in analytics UI HTML');
  const { sandbox, elements } = createAnalyticsUiDomSandbox(baseUrl);
  vm.runInNewContext(scriptMatch[1], sandbox);
  return {
    sandbox,
    elements,
    getSavedReport: () => savedReportPayload,
    getSavedAnnotations: () => savedAnnotationsPayload,
  };
}

test('Saved report + annotation reload works in both directions without stale players or team reversion', async (t) => {
  // Direction A: saved report had Home (Whalers, Alice + Carol, verified), annotation overrides to Away (Sk8Balls)
  const dirA = await runUiSession(t, {
    initialAnnotations: { 1: { scoringSide: 'right', team: 'Sk8Balls' } },
    initialGoals: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'left',
        team: 'Whalers',
        attackingEnd: 'right',
        scorer: { jersey: '10', name: 'Alice' },
        primaryAssist: { jersey: '12', name: 'Carol' },
        secondaryAssist: null,
        isUnassisted: false,
        verified: true,
      },
    ],
  });
  assert.equal(dirA.elements.get('selScoringTeam').value, 'right');
  assert.equal(dirA.elements.get('selScorer').value, '');
  assert.equal(dirA.elements.get('selA1').value, '');
  assert.equal(dirA.elements.get('chkVerified').checked, false);
  assert.match(dirA.elements.get('activeGoalHeader').textContent, /Sk8Balls/);
  assert.ok(dirA.elements.get('selScorer').options.some((o) => o.value === '99|Bob'));

  // Direction B: saved report had Away (Sk8Balls, Bob, verified), user flips back to Home (Whalers), saves annotations, and reloads
  const dirB1 = await runUiSession(t, {
    initialGoals: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'right',
        team: 'Sk8Balls',
        attackingEnd: 'left',
        scorer: { jersey: '99', name: 'Bob' },
        primaryAssist: { jersey: '24', name: 'Dan' },
        secondaryAssist: null,
        isUnassisted: false,
        verified: true,
      },
    ],
  });
  dirB1.elements.get('selScoringTeam').value = 'left';
  dirB1.elements.get('selScoringTeam').dispatchEvent({ type: 'change' });
  dirB1.elements.get('btnSaveAnn').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dirB1.getSavedAnnotations()['1'].scoringSide, 'left');
  assert.equal(dirB1.getSavedAnnotations()['1'].team, 'Whalers');

  const dirB2 = await runUiSession(t, {
    initialAnnotations: dirB1.getSavedAnnotations(),
    initialGoals: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'right',
        team: 'Sk8Balls',
        attackingEnd: 'left',
        scorer: { jersey: '99', name: 'Bob' },
        primaryAssist: { jersey: '24', name: 'Dan' },
        secondaryAssist: null,
        isUnassisted: false,
        verified: true,
      },
    ],
  });
  assert.equal(dirB2.elements.get('selScoringTeam').value, 'left');
  assert.equal(dirB2.elements.get('selScorer').value, '10|Alice');
  assert.equal(dirB2.elements.get('selA1').value, '');
  assert.equal(dirB2.elements.get('chkVerified').checked, false);
  assert.match(dirB2.elements.get('activeGoalHeader').textContent, /Whalers/);
});

test('Flipping team away and back restores original scorer/assists, and aiMeta guards attackingEnd flip', async (t) => {
  const ui = await runUiSession(t, {
    initialGoals: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'left',
        team: 'Whalers',
        attackingEnd: 'right',
        scorer: { jersey: '10', name: 'Alice' },
        primaryAssist: { jersey: '12', name: 'Carol' },
        secondaryAssist: null,
        isUnassisted: false,
        shotLocation: null,
        aiMeta: { provider: 'google_ai_studio', model: 'gemini-3.8-flash' },
        verified: false,
      },
    ],
  });

  const selTeam = ui.elements.get('selScoringTeam');
  const selScorer = ui.elements.get('selScorer');
  const selA1 = ui.elements.get('selA1');
  assert.equal(selScorer.value, '10|Alice');
  assert.equal(selA1.value, '12|Carol');

  // Flip to Away: clears Alice/Carol, does NOT flip attackingEnd because aiMeta is set
  selTeam.value = 'right';
  selTeam.dispatchEvent({ type: 'change' });
  assert.equal(selScorer.value, '');
  assert.equal(selA1.value, '');
  assert.match(ui.elements.get('metricsBar').innerHTML, /<strong>Net:<\/strong> right/);

  // Flip back to Home: restores Alice and Carol
  selTeam.value = 'left';
  selTeam.dispatchEvent({ type: 'change' });
  assert.equal(selScorer.value, '10|Alice');
  assert.equal(selA1.value, '12|Carol');
});

test('In-flight AI analysis disables team selector, forwards goal override, and discards stale responses', async (t) => {
  const calls = [];
  let resolvePending;
  const ui = await runUiSession(t, {
    aiConfig: { enabled: true, provider: 'google_ai_studio', model: 'gemini-3.8-flash', mode: 'frames', availableModels: [] },
    initialGoals: [
      {
        goalNum: 1,
        period: 1,
        score: '1-0',
        scoringSide: 'right',
        team: 'Sk8Balls',
        attackingEnd: 'left',
        scorer: { jersey: '99', name: 'Bob' },
        primaryAssist: null,
        secondaryAssist: null,
        isUnassisted: true,
        verified: false,
      },
    ],
    onAnalyzeGoal: async (goalNum, annotation) => {
      calls.push({ goalNum, annotation });
      return new Promise((resolve) => {
        resolvePending = resolve;
      });
    },
  });

  const selTeam = ui.elements.get('selScoringTeam');
  assert.equal(selTeam.value, 'right');

  // Start AI analysis: selector becomes disabled and overridden team is forwarded even without saved annotations
  ui.elements.get('btnAnalyzeOne').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].annotation.scoringSide, 'right');
  assert.equal(calls[0].annotation.team, 'Sk8Balls');
  assert.equal(selTeam.disabled, true);

  // Even if team state changes out-of-band before the delayed response resolves, the stale response is discarded
  selTeam.value = 'left';
  selTeam.dispatchEvent({ type: 'change' });
  resolvePending({
    goalNum: 1,
    period: 1,
    score: '1-0',
    scoringSide: 'right',
    team: 'Sk8Balls',
    attackingEnd: 'left',
    scorer: { jersey: '24', name: 'Dan' },
    shotLocation: { x: 80, y: 5 },
    aiMeta: { provider: 'google_ai_studio', model: 'gemini-3.8-flash' },
  });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(selTeam.disabled, false);
  assert.equal(selTeam.value, 'left');
  assert.match(ui.elements.get('activeGoalHeader').textContent, /Whalers/);
  assert.match(ui.elements.get('statusMsg').textContent, /Ignored stale AI result/);
});

test('Board-first no-AI mode hides AI chrome, defaults video click to Play/Pause, and supports Shift+Click pass origin', async (t) => {
  const ui = await runUiSession(t, {
    aiConfig: { enabled: false },
  });

  // AI-only controls should be hidden when no AI keys exist
  assert.equal(ui.elements.get('aiPill').style.display, 'none');
  assert.equal(ui.elements.get('btnAnalyzeAll').style.display, 'none');
  assert.equal(ui.elements.get('btnAnalyzeOne').style.display, 'none');
  assert.equal(ui.elements.get('aiDetails').style.display, 'none');
  assert.equal(ui.elements.get('lockPinLabel').style.display, 'none');

  // Progress pill reflects mapped/verified counts without AI clutter
  assert.equal(ui.elements.get('progressPill').textContent, '0/1 mapped · 0/1 verified');

  // Video click defaults to Play/Pause (not placing shooter crosshair)
  const vid = ui.elements.get('vid');
  assert.equal(vid.paused, true);
  ui.elements.get('vidOverlay').dispatchEvent({ type: 'click', clientX: 320, clientY: 180 });
  assert.equal(vid.paused, false);
  assert.equal(ui.elements.get('btnPlay').textContent, 'Pause');

  // Direct click on SVG rink sets shotLocation; Shift+Click sets passOrigin without flipping pinMode
  ui.elements.get('rinkSvg').dispatchEvent({ type: 'pointerdown', clientX: 75, clientY: 12, shiftKey: false, button: 0, pointerId: 1 });
  ui.elements.get('rinkSvg').dispatchEvent({ type: 'pointerup', pointerId: 1 });
  ui.elements.get('rinkSvg').dispatchEvent({ type: 'pointerdown', clientX: 48, clientY: -20, shiftKey: true, button: 0, pointerId: 2 });
  ui.elements.get('rinkSvg').dispatchEvent({ type: 'pointerup', pointerId: 2 });

  assert.equal(ui.elements.get('progressPill').textContent, '1/1 mapped · 1/1 verified');
  assert.match(ui.elements.get('metricsBar').innerHTML, /<strong>Shot:<\/strong> \(75, 12\)/);

  ui.elements.get('btnSaveAnn').click();
  ui.elements.get('btnSaveReport').click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(ui.getSavedAnnotations()['1']?.clickNorm, undefined);
  assert.deepEqual(ui.getSavedReport().goals[0].shotLocation, { x: 75, y: 12 });
  assert.deepEqual(ui.getSavedReport().goals[0].passOrigin, { x: 48, y: -20 });
});

test('AI-enabled mode keeps AI controls visible while still defaulting video click to Play/Pause', async (t) => {
  const ui = await runUiSession(t, {
    aiConfig: { enabled: true, provider: 'google_ai_studio', model: 'gemini-3.8-flash', mode: 'frames', availableModels: [] },
  });

  assert.notEqual(ui.elements.get('btnAnalyzeAll').style.display, 'none');
  assert.notEqual(ui.elements.get('btnAnalyzeOne').style.display, 'none');
  assert.notEqual(ui.elements.get('aiDetails').style.display, 'none');
  assert.notEqual(ui.elements.get('lockPinLabel').style.display, 'none');
  assert.equal(ui.elements.get('progressPill').textContent, '0/1 mapped · 0/1 verified · 0/1 AI');

  const vid = ui.elements.get('vid');
  assert.equal(vid.paused, true);
  ui.elements.get('vidOverlay').dispatchEvent({ type: 'click', clientX: 200, clientY: 120 });
  assert.equal(vid.paused, false);
  ui.elements.get('btnSaveAnn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ui.getSavedAnnotations()['1']?.clickNorm, undefined);
});
