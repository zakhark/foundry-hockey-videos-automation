import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildLocalAudioGoals,
  buildLocalAudioSegments,
  detectHornsFromAudio,
  detectWhistlesFromAudio,
} from '../src/fallback.mjs';
import { buildReviewHtml } from '../src/review-ui.mjs';
import { startStudioServer } from '../src/studio.mjs';

function makeSyntheticGameAudio(duration = 4200) {
  const broadband = new Float32Array(duration);
  const horn = new Float32Array(duration);
  const whistle = new Float32Array(duration);

  const intermissions = [
    [0, 120],       // Pre-game
    [1202, 1340],   // Intermission 1
    [2522, 2660],   // Intermission 2
    [3902, duration - 1], // Post-game
  ];
  const inQuiet = (t) => intermissions.some(([a, b]) => t >= a && t <= b);

  for (let t = 0; t < duration; t++) {
    if (inQuiet(t)) {
      broadband[t] = 0.0025;
      horn[t] = 0.0012;
      whistle[t] = 0.0005;
    } else {
      broadband[t] = 0.011;
      horn[t] = 0.0045;
      whistle[t] = 0.0018;
    }
  }

  // Early warmup buzzer (< 12 min) that should not be chosen as Period 1 end
  for (let dt = 0; dt < 2; dt++) {
    broadband[180 + dt] = 0.024;
    horn[180 + dt] = 0.022;
  }

  // Three real period-ending arena horns followed by quiet intermissions
  const periodHorns = [1200, 2520, 3900];
  for (const ht of periodHorns) {
    for (let dt = 0; dt < 2; dt++) {
      broadband[ht + dt] = 0.026;
      horn[ht + dt] = 0.025;
    }
  }

  // Three sharp high-band referee whistles during play (none inside horn guard windows)
  const whistleTimes = [400, 1750, 3100];
  for (const wt of whistleTimes) {
    whistle[wt] = 0.018;
    broadband[wt] = 0.016;
  }

  return { bands: { broadband, horn, whistle }, periodHorns, whistleTimes };
}

function extractInlineScript(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Expected an inline <script> tag');
  return match[1];
}

test('detectHornsFromAudio, detectWhistlesFromAudio, and buildLocalAudioSegments recover 3-period structure', () => {
  const duration = 4200;
  const { bands, periodHorns, whistleTimes } = makeSyntheticGameAudio(duration);

  const horns = detectHornsFromAudio(bands, duration);
  for (const expectedHorn of periodHorns) {
    assert.ok(
      horns.some((h) => Math.abs(h.t - expectedHorn) <= 3),
      `Expected detected horn near ${expectedHorn}s, got [${horns.map((h) => h.t).join(', ')}]`
    );
  }

  const whistles = detectWhistlesFromAudio(bands, duration, horns);
  for (const expectedWhistle of whistleTimes) {
    assert.ok(
      whistles.some((w) => Math.abs(w.t - expectedWhistle) <= 3),
      `Expected detected whistle near ${expectedWhistle}s, got [${whistles.map((w) => w.t).join(', ')}]`
    );
  }
  for (const h of horns) {
    assert.ok(
      whistles.every((w) => Math.abs(w.t - h.t) > 8),
      `Whistle should not fire inside horn guard window around ${h.t}s`
    );
  }

  const built = buildLocalAudioSegments(bands, duration, horns, whistles);
  assert.equal(built.segments.length, 3);
  assert.equal(built.horns.filter((h) => h.suggestedPeriod).length, 3);

  const suggested = built.horns
    .filter((h) => h.suggestedPeriod)
    .sort((a, b) => a.suggestedPeriod - b.suggestedPeriod);
  for (let i = 0; i < 3; i++) {
    assert.equal(suggested[i].suggestedPeriod, i + 1);
    assert.ok(Math.abs(suggested[i].t - periodHorns[i]) <= 3);
  }
  assert.ok(built.segments[0].start < built.segments[0].end);
  assert.ok(built.segments[0].end < built.segments[1].start);
  assert.ok(built.segments[1].end < built.segments[2].start);
});

test('buildLocalAudioSegments handles zero and single horn edge cases gracefully', () => {
  const duration = 4200;
  const { bands } = makeSyntheticGameAudio(duration);

  const emptyResult = buildLocalAudioSegments(bands, duration, [], []);
  assert.deepEqual(emptyResult.segments, [{ start: 0, end: duration }]);
  assert.deepEqual(emptyResult.horns, []);

  const singleResult = buildLocalAudioSegments(bands, duration, [{ t: 1200, score: 0.6 }], []);
  assert.equal(singleResult.segments.length, 3);
  assert.equal(singleResult.horns.length, 1);
  assert.equal(singleResult.horns[0].suggestedPeriod, 1);
});

test('buildLocalAudioGoals generates chronological local audio goal drafts and candidate arrays', () => {
  const duration = 4200;
  const { bands } = makeSyntheticGameAudio(duration);
  const segments = [
    { start: 120, end: 1203 },
    { start: 1340, end: 2523 },
    { start: 2660, end: 3960 },
  ];
  const summary = [
    { period: 1, clockTime: '10:00', scoringSide: 'left', team: 'Tigers', scorer: 'A. One' },
    { period: 2, clockTime: '08:00', scoringSide: 'right', team: 'Bears', scorer: 'B. Two' },
    { period: 3, clockTime: '07:00', scoringSide: 'left', team: 'Tigers', scorer: 'C. Three' },
  ];

  const goals = buildLocalAudioGoals(bands, segments, summary, {
    leftTeam: 'Tigers',
    rightTeam: 'Bears',
  });

  assert.equal(goals.length, 3);
  assert.deepEqual(
    goals.map((g) => g.score),
    ['1-0', '1-1', '2-1']
  );
  assert.equal(goals[0].period, 1);
  assert.equal(goals[0].clockTime, '10:00');
  for (let i = 0; i < goals.length; i++) {
    const g = goals[i];
    const seg = segments[i];
    assert.ok(g.rawTime >= seg.start && g.rawTime <= seg.end, `Goal ${i + 1} rawTime outside segment`);
    assert.ok(Array.isArray(g.candidates) && g.candidates.length >= 2 && g.candidates.length <= 3);
    if (i > 0) assert.ok(g.rawTime > goals[i - 1].rawTime);
  }
});

test('buildReviewHtml compiles cleanly with local-audio cues, goal candidate chips, and keyboard shortcuts', () => {
  const html = buildReviewHtml({
    mode: 'process',
    videoPath: 'C:/tmp/sample.mp4',
    duration: 4200,
    transitionSec: 1,
    date: '2026-12-01',
    teams: 'Tigers vs Bears',
    detectionMode: 'local-audio',
    audioCues: {
      horns: [{ t: 1200, score: 0.5, suggestedPeriod: 1 }],
      whistles: [{ t: 400, score: 1.4 }],
    },
    segments: [{ period: 1, start: 120, end: 1203 }],
    goals: [
      {
        team: 'Tigers',
        score: '1-0',
        scorer: 'A. One',
        period: 1,
        clockTime: '11:30',
        rawTime: 400,
        candidates: [400, 460, 340],
      },
    ],
  });

  const script = extractInlineScript(html);
  assert.doesNotThrow(() => new Function(script));
  assert.ok(html.includes('"detectionMode":"local-audio"'));
  assert.ok(html.includes('cueBarHost'));
  assert.ok(html.includes('jumpCue'));
  assert.ok(html.includes('pickGoalCandidate'));
  assert.ok(html.includes('addGoal'));
  assert.ok(html.includes('removeGoal'));
  assert.ok(html.includes('goal-cands'));
  assert.ok(html.includes('+ Add goal'));
  assert.ok(html.includes('KeyH') && html.includes('KeyW'));
});

test('Studio server renders local-audio hints and passes audioCues to /game/:id/review-cuts', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-audio-studio-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const id = '999002';
  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'dummy');
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.meta.json`),
    JSON.stringify({ watchId: id, date: '2026-12-01', teams: 'Tigers vs Bears', away: 'Tigers', home: 'Bears' })
  );
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.plan.json`),
    JSON.stringify({
      input: path.join(downloadsDir, `${id}.mp4`),
      duration: 4200,
      transitionSec: 1,
      date: '2026-12-01',
      teams: 'Tigers vs Bears',
      detectionMode: 'local-audio',
      audioCues: {
        horns: [{ t: 1200, score: 0.5, suggestedPeriod: 1 }],
        whistles: [{ t: 400, score: 1.4 }, { t: 1750, score: 1.2 }],
      },
      segments: [{ period: 1, start: 120, end: 1203 }],
      goals: [],
    })
  );

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ schema: 'games-v1', season: 1, games: [] }),
    }),
  });
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const studioRes = await fetch(studio.url);
  assert.equal(studioRes.status, 200);
  const studioHtml = await studioRes.text();
  assert.doesNotThrow(() => new Function(extractInlineScript(studioHtml)));
  assert.ok(studioHtml.includes('No visible scoreboard? Use audio and optional AI'));
  assert.ok(studioHtml.includes('whistles'));

  const reviewRes = await fetch(new URL(`/game/${id}/review-cuts`, studio.url));
  assert.equal(reviewRes.status, 200);
  const reviewHtml = await reviewRes.text();
  assert.doesNotThrow(() => new Function(extractInlineScript(reviewHtml)));
  assert.ok(reviewHtml.includes('"detectionMode":"local-audio"'));
  assert.ok(reviewHtml.includes('"suggestedPeriod":1'));

  const savePlanRes = await fetch(new URL(`/api/games/${id}/plan`, studio.url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Token': studio.token,
    },
    body: JSON.stringify({
      segments: [{ period: 1, start: 125, end: 1203 }],
      goals: [],
    }),
  });
  assert.equal(savePlanRes.status, 200);
  const savedPlan = JSON.parse(fs.readFileSync(path.join(downloadsDir, `${id}.plan.json`), 'utf8'));
  assert.equal(savedPlan.detectionMode, 'local-audio');
  assert.equal(savedPlan.audioCues.horns.length, 1);
  assert.equal(savedPlan.audioCues.whistles.length, 2);
  assert.deepEqual(savedPlan.segments, [{ period: 1, start: 125, end: 1203 }]);
});
