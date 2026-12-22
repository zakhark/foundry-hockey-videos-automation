import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import crypto from 'node:crypto';

import { probeVideo, resolveBinary, runCommand } from '../src/ffmpeg.mjs';
import {
  buildHighlightChaptersText,
  buildHighlightTimeline,
  buildInitialHighlightsProject,
  computeHeadToHeadSummary,
  computeMomentAudioTiming,
  computeStandingsFromGames,
  computeTtsCacheHash,
  designHockeyBroadcastVoices,
  enrichTimelineMomentsContext,
  ensureGoalHornWav,
  ensureReplayStingerWav,
  fetchLeagueStandingsContext,
  generateCommentaryScript,
  loadSavedHockeyVoices,
  normalizeHighlightSettings,
  parseLeagueHomepageStandingsHtml,
  parseLeagueScheduleHtml,
  renderHighlightsVideo,
  renderVerticalShort,
  resolveTargetPaths,
  rewriteCommentarySegment,
  syncMomentsFromPlan,
  synthesizeCommentarySegment,
  toSpokenTeamName,
  wrapPcm16AsWav,
} from '../src/highlights.mjs';
import { closeVideoStreamsForPath, streamVideoWithRanges } from '../src/review-ui.mjs';
import { replaceFileSafely, startStudioServer } from '../src/studio.mjs';
import { parseArgs as parseUploadArgs, resolveMetadata as resolveUploadMetadata, saveYoutubeMetadata } from '../src/upload.mjs';

function makeSilentWavBuffer(durationSec = 0.6, sampleRate = 24000) {
  const numSamples = Math.max(100, Math.round(durationSec * sampleRate));
  const pcm = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 4000);
    pcm.writeInt16LE(val, i * 2);
  }
  return wrapPcm16AsWav(pcm, sampleRate, 1);
}

test('project initialization, syncing, spoken names, and non-overlapping timeline builder', () => {
  assert.equal(toSpokenTeamName('Sk8Balls'), 'Skateballs');
  assert.equal(toSpokenTeamName('Sk8 Balls'), 'Skateballs');
  assert.equal(toSpokenTeamName('Kodiaks'), 'Kodiaks');

  const downloadsDir = path.join(os.tmpdir(), 'downloads-check');
  for (const input of [
    '131036',
    'downloads/131036.mp4',
    path.join(downloadsDir, '131036.mp4'),
    'downloads/131036.edited.mp4',
    'downloads/131036.highlights.mp4',
  ]) {
    const resolved = resolveTargetPaths(input, downloadsDir);
    assert.equal(resolved.id, '131036', `failed id for ${input}`);
    assert.equal(path.basename(resolved.planPath), '131036.plan.json', `failed planPath for ${input}`);
  }

  const plan = {
    date: '2026.12.07',
    teams: 'Sk8Balls vs Kodiaks',
    duration: 4000,
    segments: [
      { start: 100, end: 1200 },
      { start: 1300, end: 2400 },
      { start: 2500, end: 3600 },
    ],
    goals: [
      { score: '0-1', scoringSide: 'right', team: 'Sk8Balls', rawTime: 200, scorer: 'Corrigan Lewis' },
      { score: '1-1', scoringSide: 'left', team: 'Kodiaks', rawTime: 205, scorer: 'Hunter Henderson' },
      { score: '1-2', scoringSide: 'right', team: 'Sk8Balls', rawTime: 1800, scorer: 'Brian Kornfield', goalType: 'PP' },
    ],
  };
  const meta = {
    leftTeam: 'Kodiaks',
    rightTeam: 'Sk8Balls',
    location: 'Jersey Shore Arena',
    scoringSummary: [
      { goalNum: 1, period: '1', clockTime: '13:00', scoringSide: 'right', team: 'Sk8Balls', scorer: 'Corrigan Lewis', jersey: '9' },
      { goalNum: 2, period: '1', clockTime: '12:55', scoringSide: 'left', team: 'Kodiaks', scorer: 'Hunter Henderson', jersey: '12' },
      { goalNum: 3, period: '2', clockTime: '05:00', scoringSide: 'right', team: 'Sk8Balls', goalType: 'PP', scorer: 'Brian Kornfield', jersey: '88' },
    ],
  };

  const proj = buildInitialHighlightsProject({
    id: '110427',
    plan,
    meta,
    teamOverride: 'Sk8Balls',
    introContext: 'Sk8Balls lead the league.',
  });

  assert.equal(proj.ourTeam, 'Sk8Balls');
  assert.equal(proj.awayTeam, 'Sk8Balls');
  assert.equal(proj.homeTeam, 'Kodiaks');
  assert.equal(proj.moments.length, 3);
  assert.equal(proj.moments[0].siren, true);
  assert.equal(proj.moments[1].siren, false);
  assert.equal(proj.moments[2].siren, true);
  assert.equal(proj.moments[0].jersey, '9');
  assert.equal(proj.moments[2].period, 2);

  // Add a manual save and sync with updated plan
  proj.moments.push({
    id: 'm-save-1',
    source: 'manual',
    type: 'save',
    included: true,
    rawTime: 2900,
    period: 3,
    team: 'Sk8Balls',
    player: 'Johnathan Smedile',
    note: 'Glove save on breakaway',
    leadSec: 6,
    tailSec: 4,
    siren: false,
  });
  const synced = syncMomentsFromPlan(proj, plan, meta);
  assert.equal(synced.moments.length, 4);
  assert.equal(synced.moments[3].id, 'm-save-1');

  const timeline = buildHighlightTimeline(synced, plan, meta);
  assert.equal(timeline[0].kind, 'intro');
  assert.equal(timeline[timeline.length - 1].kind, 'outro');

  const kinds = timeline.map((t) => t.kind);
  assert.deepEqual(kinds, ['intro', 'moment', 'moment', 'period-break', 'moment', 'period-break', 'moment', 'outro']);

  // Period breaks point to real end-of-period video timestamps
  const p1End = timeline[3];
  assert.equal(p1End.segStart, 100);
  assert.equal(p1End.segEnd, 1200);
  assert.equal(p1End.rawEnd, 1200);
  assert.ok(p1End.rawStart < p1End.rawEnd && p1End.rawStart >= p1End.segStart);

  // Back-to-back goals at rawTime 200 and 205 should not overlap prior moment timestamp
  const g1 = timeline[1];
  const g2 = timeline[2];
  assert.ok(g2.rawStart >= g1.moment.rawTime, `expected g2.rawStart (${g2.rawStart}) >= g1.rawTime (${g1.moment.rawTime})`);
  assert.deepEqual(g1.scoreAfter, { away: 1, home: 0 });
  assert.deepEqual(g2.scoreAfter, { away: 1, home: 1 });
  assert.deepEqual(timeline[timeline.length - 1], {
    ...timeline[timeline.length - 1],
    awayScore: 2,
    homeScore: 1,
  });

  // Moment commentary timing: goal commentary starts at T-1.5s (clamped >= 0.25s), other moments start at T, and audio never gets cut off
  const goalTiming = computeMomentAudioTiming({
    momentOffset: 8.0,
    baseLiveDur: 13.0,
    replayNetDur: 7.7,
    commentaryDur: 11.0,
    fadeSec: 0.6,
    isGoal: true,
  });
  assert.equal(goalTiming.commStartSec, 6.5);
  assert.ok(goalTiming.totalDur >= goalTiming.commStartSec + 11.0 + 0.9 + 0.6);

  const earlyGoalTiming = computeMomentAudioTiming({
    momentOffset: 1.0,
    baseLiveDur: 6.0,
    replayNetDur: 0,
    commentaryDur: 4.0,
    fadeSec: 0.6,
    isGoal: true,
  });
  assert.equal(earlyGoalTiming.commStartSec, 0.25);

  const longGoalTiming = computeMomentAudioTiming({
    momentOffset: 8.0,
    baseLiveDur: 13.0,
    replayNetDur: 7.7,
    commentaryDur: 14.5,
    fadeSec: 0.6,
    isGoal: true,
  });
  assert.equal(longGoalTiming.commStartSec, 6.5);
  assert.ok(longGoalTiming.liveDur > 13.0);
  assert.ok(longGoalTiming.totalDur >= longGoalTiming.commStartSec + 14.5 + 0.9 + 0.6);

  const saveTiming = computeMomentAudioTiming({
    momentOffset: 8.0,
    baseLiveDur: 13.0,
    replayNetDur: 0,
    commentaryDur: 9.0,
    fadeSec: 0.6,
    isGoal: false,
  });
  assert.equal(saveTiming.commStartSec, 8.0);
  assert.ok(saveTiming.liveDur >= 8.0 + 9.0 + 0.9 + 0.6);

  const customOffsetTiming = computeMomentAudioTiming({
    momentOffset: 8.0,
    baseLiveDur: 13.0,
    replayNetDur: 0,
    commentaryDur: 5.0,
    fadeSec: 0.6,
    isGoal: true,
    commOffsetSec: -2.25,
  });
  assert.equal(customOffsetTiming.commStartSec, 5.75);

  // Enrichment (streaks, hat-trick, analytics, boxscore) & YouTube chapters builder
  const enrichPlan = {
    teams: 'Sk8Balls vs Kodiaks',
    segments: [{ start: 10, end: 500 }],
    goals: [
      { rawTime: 100, team: 'Sk8Balls', scoringSide: 'right', scorer: 'Corrigan Lewis' },
      { rawTime: 220, team: 'Sk8Balls', scoringSide: 'right', scorer: 'Corrigan Lewis' },
      { rawTime: 340, team: 'Sk8Balls', scoringSide: 'right', scorer: 'Corrigan Lewis' },
    ],
  };
  const enrichProj = buildInitialHighlightsProject({ id: '99', plan: enrichPlan, teamOverride: 'Sk8Balls' });
  const enrichTimeline = buildHighlightTimeline(enrichProj, enrichPlan);
  const enriched = enrichTimelineMomentsContext(enrichTimeline, {
    boxscore: { away: { players: [{ name: 'Corrigan Lewis', goals: 3, assists: 1, points: 4 }] } },
    analytics: {
      goals: [
        {
          rawTime: 100.5,
          shotType: 'wrist',
          shotZone: 'slot',
          shotDistanceFt: 18,
          primaryAssist: { name: 'Jerry Petrolito' },
        },
      ],
    },
  });
  assert.equal(enriched.get('goal-1').playerGoalNumberInGame, 1);
  assert.equal(enriched.get('goal-1').shotType, 'wrist');
  assert.deepEqual(enriched.get('goal-1').assists, ['Jerry Petrolito']);
  assert.match(enriched.get('goal-2').milestone, /2nd goal/);
  assert.match(enriched.get('goal-3').milestone, /HAT TRICK/);

  const chText = buildHighlightChaptersText(enrichTimeline, [10, 15, 14, 14, 8], 0.5);
  assert.match(chText, /^00:00 Pre-Game Intro/m);
  assert.match(chText, /^00:10 Goal - Sk8Balls \(1-0\) - Corrigan Lewis/m);
  assert.match(chText, /^00:24 Goal - Sk8Balls \(2-0\) - Corrigan Lewis/m);
});

test('fetchLeagueStandingsContext parses standings.json, computes from games.json, and handles offline', async () => {
  // 1. Direct standings.json
  const res1 = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    ourTeam: 'Sk8Balls',
    fetchImpl: async (url) => {
      if (url.endsWith('standings.json')) {
        return {
          ok: true,
          json: async () => [
            { rank: 1, team: 'Sk8Balls', wins: 9, losses: 1, ties: 0, points: 18, last5: '5-0' },
            { rank: 12, team: 'Kodiaks', wins: 2, losses: 8, ties: 0, points: 4, last5: '2-3' },
          ],
        };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(res1.source, 'standings.json');
  assert.match(res1.summaryText, /Sk8Balls: #1 in standings/);
  assert.match(res1.summaryText, /Last 5: 5-0/);
  assert.match(res1.summaryText, /Kodiaks: #12 in standings/);

  // 2. Computed from games.json when standings.json returns 404
  const res2 = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    ourTeam: 'Sk8Balls',
    gameDate: '2026-12-07',
    fetchImpl: async (url) => {
      if (url.endsWith('standings.json')) return { ok: false, status: 404 };
      if (url.endsWith('games.json')) {
        return {
          ok: true,
          json: async () => ({
            schema: 'games-v1',
            season: 15,
            games: [
              { num: 1, date: '2026-11-10', away: 'Sk8Balls', home: 'Whalers', awayScore: 5, homeScore: 2 },
              { num: 2, date: '2026-11-20', away: 'Kodiaks', home: 'Sk8Balls', awayScore: 1, homeScore: 4 },
              { num: 3, date: '2026-12-07', away: 'Sk8Balls', home: 'Kodiaks', awayScore: 7, homeScore: 3 },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(res2.source, 'games.json');
  assert.equal(res2.ourTeamStanding.wins, 2);
  assert.equal(res2.ourTeamStanding.rank, 1);
  assert.equal(res2.opponentStanding.losses, 1);

  // 3. Scoreless games.json does NOT coerce null scores into 0-0 ties; falls through to /schedule HTML with pre-game date cutoff
  const scheduleHtmlSample = `
    <tr data-teams="kodiaks sk8balls" data-href="games/77.html"><td class="num">77</td><td data-v="2026-11-16T00:00:00.000Z">Mon</td><td>8:00</td><td>JSA</td><td><a class="team" href="teams/sk8balls.html"><img src="x.png">Sk8Balls</a> @ <a class="team" href="teams/whalers.html">Whalers</a></td><td><a>5–2</a></td></tr>
    <tr data-teams="flamingos sk8balls" data-href="games/78.html"><td class="num">78</td><td data-v="2026-11-20T00:00:00.000Z">Fri</td><td>8:00</td><td>JSA</td><td><a class="team" href="teams/sk8balls.html">Sk8Balls</a> @ <a class="team" href="teams/flamingos.html">Flamingos</a></td><td><a>2–3 OT</a></td></tr>
    <tr data-teams="kodiaks flamingos" data-href="games/81.html"><td class="num">81</td><td data-v="2026-11-22T00:00:00.000Z">Sun</td><td>8:00</td><td>JSA</td><td><a class="team" href="teams/kodiaks.html">Kodiaks</a> @ <a class="team" href="teams/flamingos.html">Flamingos</a></td><td><a>4–2</a></td></tr>
    <tr data-teams="kodiaks sk8balls" data-href="games/97.html"><td class="num">97</td><td data-v="2026-12-07T00:00:00.000Z">Mon</td><td>8:30</td><td>JSA</td><td><a class="team" href="teams/sk8balls.html">Sk8Balls</a> @ <a class="team" href="teams/kodiaks.html">Kodiaks</a></td><td><a>7–3</a></td></tr>
    <tr data-teams="sk8balls green-goombas" data-href="games/107.html"><td class="num">107</td><td data-v="2026-12-18T00:00:00.000Z">Fri</td><td>9:00</td><td>JSA</td><td><a class="team" href="teams/sk8balls.html">Sk8Balls</a> @ <a class="team" href="teams/green-goombas.html">Green Goombas</a></td><td>Preview</td></tr>
    <h2 id="changes">Schedule changes</h2>
  `;
  const parsedSchedule = parseLeagueScheduleHtml(scheduleHtmlSample);
  assert.equal(parsedSchedule.length, 4);
  assert.equal(parsedSchedule[1].extra, 'OT');

  const resSchedule = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    ourTeam: 'Sk8Balls',
    gameDate: '2026-12-07',
    fetchImpl: async (url) => {
      if (url.endsWith('games.json')) {
        return {
          ok: true,
          json: async () => ({
            schema: 'games-v1',
            season: 15,
            games: [
              { num: 77, date: '2026-11-16', away: 'Sk8Balls', home: 'Whalers', ttsGameId: 88328 },
              { num: 97, date: '2026-12-07', away: 'Sk8Balls', home: 'Kodiaks', ttsGameId: 88343 },
            ],
          }),
        };
      }
      if (url.endsWith('/schedule')) {
        return { ok: true, text: async () => scheduleHtmlSample };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(resSchedule.source, 'league-schedule');
  assert.equal(resSchedule.isHistorical, true);
  assert.equal(resSchedule.asOfDate, '2026-12-07');
  assert.match(resSchedule.summaryText, /^Standings entering 2026-12-07:/);
  // Game #97 on 2026-12-07 itself is excluded; Sk8Balls had 1W 0L 1OTL = 3 pts entering 12-07
  assert.equal(resSchedule.ourTeamStanding.wins, 1);
  assert.equal(resSchedule.ourTeamStanding.losses, 0);
  assert.equal(resSchedule.ourTeamStanding.otl, 1);
  assert.equal(resSchedule.ourTeamStanding.points, 3);
  assert.equal(resSchedule.ourTeamStanding.last5, '1-0-1 (WO)');

  // 4. League homepage standings table fallback when /schedule is unavailable
  const homeHtmlSample = `
    <table class="sortable pin-2">
      <thead><tr><th>#</th><th>Team</th><th>GP</th><th>W</th><th>L</th><th>OTL</th><th>PTS</th><th>P%</th><th>GF</th><th>GA</th><th>DIFF</th><th>GF/G</th><th>GA/G</th><th>PIM</th><th>Streak</th><th>Last 5</th></tr></thead>
      <tbody>
        <tr><td>1</td><td><a class="team">Sk8Balls</a></td><td>15</td><td>13</td><td>1</td><td>1</td><td>27</td><td>90%</td><td>73</td><td>34</td><td>+39</td><td>4.87</td><td>2.27</td><td>8</td><td>W7</td><td><span class="form"><i>W</i><i>W</i><i>W</i><i>W</i><i>W</i></span></td></tr>
        <tr><td>12</td><td><a class="team">Kodiaks</a></td><td>15</td><td>2</td><td>11</td><td>2</td><td>6</td><td>20%</td><td>35</td><td>90</td><td>-55</td><td>2.33</td><td>6.00</td><td>14</td><td>L1</td><td><span class="form"><i>L</i><i>L</i><i>W</i><i>W</i><i>L</i></span></td></tr>
      </tbody>
    </table>
  `;
  assert.equal(parseLeagueHomepageStandingsHtml(homeHtmlSample).length, 2);
  const resHome = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    ourTeam: 'Sk8Balls',
    gameDate: '2026-12-07',
    fetchImpl: async (url) => {
      if (url === 'https://league.example/') {
        return { ok: true, text: async () => homeHtmlSample };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(resHome.source, 'league-standings');
  assert.equal(resHome.isHistorical, false);
  assert.equal(resHome.ourTeamStanding.wins, 13);
  assert.equal(resHome.ourTeamStanding.last5, '5-0 (WWWWW)');
  assert.equal(computeStandingsFromGames([{ date: '2026-11-01', away: 'A', home: 'B', awayScore: null, homeScore: null }]).length, 0);

  // 5. Offline fallback never throws
  const res3 = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(res3.source, 'unavailable');
  assert.equal(res3.summaryText, '');
});

test('generateCommentaryScript and synthesizeCommentarySegment use Interactions API and cache WAVs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-ai-'));
  try {
    fs.mkdirSync(path.join(tmpDir, '.auth'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.auth', 'ai.json'),
      JSON.stringify({
        providers: [{ provider: 'google_ai_studio', apiKey: 'test-key-123', priority: 1, models: ['gemini-4-hydrogen'] }],
      })
    );

    const plan = {
      date: '2026.12.07',
      teams: 'Sk8Balls vs Kodiaks',
      duration: 600,
      segments: [{ start: 10, end: 500 }],
      goals: [{ score: '1-0', scoringSide: 'right', team: 'Sk8Balls', rawTime: 100, scorer: 'Corrigan Lewis' }],
    };
    const project = buildInitialHighlightsProject({
      id: 'test1',
      plan,
      teamOverride: 'Sk8Balls',
      introContext: 'Skateballs are in 1st place.',
    });

    const requests = [];
    const script = await generateCommentaryScript({
      project,
      plan,
      rootDir: tmpDir,
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        requests.push({ url, body });
        return {
          ok: true,
          json: async () => ({
            steps: [
              {
                type: 'model_output',
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      segments: [
                        {
                          id: 'intro',
                          title: 'Sk8Balls vs Kodiaks',
                          subtitle: 'Game Highlights',
                          lines: [
                            { speaker: 'PlayByPlay', style: 'excited open', text: 'Skateballs are facing Kodiaks!' },
                            { speaker: 'Color', style: 'analytical', text: 'Skateballs come in red hot.' },
                          ],
                        },
                        {
                          id: 'goal-1',
                          title: 'GOAL · Sk8Balls',
                          subtitle: 'Corrigan Lewis',
                          lines: [
                            { speaker: 'PlayByPlay', style: 'high energy', text: 'Lewis shoots and he scores! Skateballs lead 1 to 0!' },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            ],
          }),
        };
      },
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1/interactions');
    assert.equal(requests[0].body.model, 'gemini-4-hydrogen');
    assert.equal(requests[0].body.response_format.mime_type, 'application/json');
    assert.match(requests[0].body.system_instruction, /Skateballs/);
    assert.equal(script.segments.length, 3); // intro, goal-1, outro (outro filled by fallback)
    assert.equal(script.segments[2].id, 'outro');

    // TTS multi-speaker with raw PCM wrapping + cache hit
    const cacheDir = path.join(tmpDir, 'cache');
    const ttsCalls = [];
    const rawPcm = Buffer.alloc(2400, 1);
    const ttsFetch = async (url, init) => {
      ttsCalls.push({ url, body: JSON.parse(init.body) });
      return {
        ok: true,
        json: async () => ({
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'audio', mime_type: 'audio/l16', data: rawPcm.toString('base64') }],
            },
          ],
        }),
      };
    };

    const res1 = await synthesizeCommentarySegment({
      segment: script.segments[0],
      settings: project.settings,
      cacheDir,
      apiKey: 'test-key-123',
      fetchImpl: ttsFetch,
    });
    assert.equal(ttsCalls.length, 1);
    assert.equal(ttsCalls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(ttsCalls[0].body.model, 'gemini-3.8-flash-tts');
    assert.ok(Array.isArray(ttsCalls[0].body.generation_config.speech_config.speakers));
    assert.equal(res1.cached, false);
    assert.ok(fs.existsSync(res1.wavPath));
    assert.equal(fs.readFileSync(res1.wavPath).subarray(0, 4).toString('ascii'), 'RIFF');

    // Second call with identical inputs hits cache without calling fetch
    const res2 = await synthesizeCommentarySegment({
      segment: script.segments[0],
      settings: project.settings,
      cacheDir,
      apiKey: 'test-key-123',
      fetchImpl: ttsFetch,
    });
    assert.equal(ttsCalls.length, 1);
    assert.equal(res2.cached, true);
    assert.equal(res2.wavPath, res1.wavPath);

    // Single-speaker turn inside duo mode uses [{ voice }]
    const res3 = await synthesizeCommentarySegment({
      segment: script.segments[1],
      settings: project.settings,
      cacheDir,
      apiKey: 'test-key-123',
      fetchImpl: ttsFetch,
    });
    assert.equal(ttsCalls.length, 2);
    assert.ok(Array.isArray(ttsCalls[1].body.generation_config.speech_config));
    assert.equal(ttsCalls[1].body.generation_config.speech_config[0].voice, 'Fenrir');
    assert.ok(fs.existsSync(res3.wavPath));

    // Voice Design test
    const sampleDir = path.join(tmpDir, 'voice-samples');
    const voiceReqs = [];
    const wavSample = makeSilentWavBuffer(0.4, 24000);
    const designed = await designHockeyBroadcastVoices({
      rootDir: tmpDir,
      sampleDir,
      apiKey: 'test-key-123',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        voiceReqs.push({ url, body });
        const roleIdx = voiceReqs.length;
        return {
          ok: true,
          json: async () => ({
            id: `voice_hockey_${roleIdx}`,
            sample_audio: { mime_type: 'audio/wav', data: wavSample.toString('base64') },
          }),
        };
      },
    });
    assert.equal(voiceReqs.length, 2);
    assert.equal(voiceReqs[0].url, 'https://generativelanguage.googleapis.com/v1beta/voices');
    assert.equal(voiceReqs[0].body.voice.type, 'prompted');
    assert.equal(voiceReqs[0].body.voice.language_code, 'en-US');
    assert.equal(voiceReqs[1].body.voice.language_code, 'en-CA');
    assert.equal(designed.playByPlay.id, 'voice_hockey_1');
    assert.equal(designed.color.id, 'voice_hockey_2');
    assert.ok(fs.existsSync(path.join(sampleDir, 'voice-playbyplay.wav')));
    assert.ok(fs.existsSync(path.join(sampleDir, 'voice-color.wav')));
    const reloaded = loadSavedHockeyVoices(tmpDir);
    assert.equal(reloaded.playByPlay.id, 'voice_hockey_1');
    assert.equal(reloaded.color.id, 'voice_hockey_2');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('real FFmpeg end-to-end highlight render produces valid MP4 with commentary and goal horn', async () => {
  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-ffmpeg-'));

  try {
    const rawVideo = path.join(tmpDir, 'game.mp4');
    // Generate a 14-second synthetic 640x360 MP4 with sine rink audio
    await runCommand(ffmpegBin, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=14',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:sample_rate=48000:duration=14',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-ac',
      '2',
      rawVideo,
    ]);

    const hornPath = path.join(tmpDir, 'horn.wav');
    await ensureGoalHornWav(ffmpegBin, hornPath);
    assert.ok(fs.existsSync(hornPath) && fs.statSync(hornPath).size > 5000);

    const plan = {
      date: '2026.12.07',
      teams: 'Sk8Balls vs Kodiaks',
      duration: 14,
      segments: [
        { start: 0, end: 7 },
        { start: 7, end: 14 },
      ],
      goals: [{ score: '0-1', scoringSide: 'right', team: 'Sk8Balls', rawTime: 4.5, scorer: 'Corrigan Lewis' }],
    };

    const project = buildInitialHighlightsProject({
      id: 'smoke',
      plan,
      teamOverride: 'Sk8Balls',
      settings: {
        clipLeadSec: 3,
        clipTailSec: 2,
        introClipSec: 4,
        intermissionCardSec: 4,
        outroClipSec: 4,
        transitionSec: 0.4,
        replayEnabled: true,
        replayLeadSec: 2.0,
        replayTailSec: 1.0,
        replaySpeed: 0.5,
      },
    });
    project.moments[0].replay = true;
    project.moments.push({
      id: 'm-save',
      source: 'manual',
      type: 'save',
      included: true,
      rawTime: 10.5,
      period: 2,
      team: 'Kodiaks',
      player: 'Goalie',
      note: 'Pad save',
      leadSec: 2.5,
      tailSec: 2,
      siren: false,
      replay: false,
    });

    const timeline = buildHighlightTimeline(project, plan);
    project.script = {
      generatedAt: new Date().toISOString(),
      provider: 'test',
      model: 'test',
      segments: timeline.map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        lines: [{ speaker: 'PlayByPlay', style: 'crisp', text: `Call for ${item.id}` }],
      })),
    };

    // Pre-populate WAV cache so no network call is needed during FFmpeg smoke render
    const cacheDir = path.join(tmpDir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const normSettings = normalizeHighlightSettings(project.settings);
    const shortWavBuf = makeSilentWavBuffer(0.7, 24000);
    const longIntroWavBuf = makeSilentWavBuffer(4.5, 24000);
    for (const seg of project.script.segments) {
      const hash = computeTtsCacheHash({
        ttsModel: normSettings.ttsModel,
        commentaryMode: normSettings.commentaryMode,
        playByPlayVoice: normSettings.playByPlayVoice,
        colorVoice: normSettings.colorVoice,
        lines: seg.lines,
      });
      fs.writeFileSync(path.join(cacheDir, `tts-${hash}.wav`), seg.id === 'intro' ? longIntroWavBuf : shortWavBuf);
    }

    const outPath = path.join(tmpDir, 'smoke.highlights.mp4');
    const chaptersOutPath = path.join(tmpDir, 'smoke.highlights.chapters.txt');
    const stingerPath = path.join(tmpDir, 'stinger.wav');
    await ensureReplayStingerWav(ffmpegBin, stingerPath);
    assert.ok(fs.existsSync(stingerPath) && fs.statSync(stingerPath).size > 5000);

    await renderHighlightsVideo({
      ffmpegBin,
      ffprobeBin,
      inputPath: rawVideo,
      plan,
      project,
      outPath,
      chaptersOutPath,
      tempDir: path.join(tmpDir, 'work'),
      cacheDir,
      hwaccel: false,
    });

    assert.ok(fs.existsSync(outPath));
    assert.ok(fs.existsSync(chaptersOutPath));
    const chaptersTxt = fs.readFileSync(chaptersOutPath, 'utf8');
    assert.match(chaptersTxt, /^00:00 Pre-Game Intro/m);
    assert.match(chaptersTxt, /Goal - Sk8Balls/);

    const info = probeVideo(ffprobeBin, outPath);
    assert.equal(info.width, 640);
    assert.equal(info.height, 360);
    // 6.1s intro (4.5s comm + padding) + ~10.7s goal+replay + 4s period break + 4.5s save + 4s outro - xfades > 20s
    assert.ok(info.duration > 20, `expected highlight duration with replay & extended intro > 20s, got ${info.duration}`);

    // Test 9:16 vertical Short export with replay + horn + stinger + badge
    const shortPath = path.join(tmpDir, 'smoke.short-goal-1.mp4');
    await renderVerticalShort({
      ffmpegBin,
      ffprobeBin,
      inputPath: rawVideo,
      plan,
      project,
      momentId: 'goal-1',
      outPath: shortPath,
      tempDir: path.join(tmpDir, 'work-short'),
      cacheDir,
      hwaccel: false,
    });
    assert.ok(fs.existsSync(shortPath));
    const shortInfo = probeVideo(ffprobeBin, shortPath);
    assert.equal(shortInfo.width, 1080);
    assert.equal(shortInfo.height, 1920);
    assert.ok(shortInfo.duration > 7, `expected vertical short duration > 7s, got ${shortInfo.duration}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generateCommentaryScript attaches inline MP4 clips for Gemini multimodal analysis and falls back to text-only on error', async () => {
  const ffmpegBin = resolveBinary('ffmpeg');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-multimodal-'));
  try {
    const rawVideo = path.join(tmpDir, 'game.mp4');
    await runCommand(ffmpegBin, [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=8',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=8',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      rawVideo,
    ]);

    fs.mkdirSync(path.join(tmpDir, '.auth'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.auth', 'ai.json'),
      JSON.stringify({
        providers: [{ provider: 'google_ai_studio', apiKey: 'mm-key', priority: 1, models: ['gemini-4-hydrogen'] }],
      })
    );

    const plan = {
      date: '2026.12.14',
      teams: 'Sk8Balls vs Clockwork Orange',
      duration: 8,
      segments: [{ start: 0, end: 8 }],
      goals: [{ team: 'Sk8Balls', rawTime: 5, scorer: 'Corrigan Lewis' }],
    };
    const project = buildInitialHighlightsProject({ id: 'mm', plan, teamOverride: 'Sk8Balls' });

    // 1. Multimodal succeeds and sends video/mp4 inline block
    let capturedBody = null;
    const script1 = await generateCommentaryScript({
      project,
      plan,
      videoPath: rawVideo,
      cacheDir: path.join(tmpDir, 'cache'),
      ffmpegBin,
      rootDir: tmpDir,
      fetchImpl: async (url, init) => {
        capturedBody = JSON.parse(init.body);
        return {
          ok: true,
          json: async () => ({
            outputs: [
              {
                type: 'text',
                text: JSON.stringify({
                  segments: [
                    { id: 'intro', title: 'Intro', subtitle: '', lines: [{ speaker: 'PlayByPlay', style: 'lively', text: 'Welcome!' }] },
                    { id: 'goal-1', title: 'Goal!', subtitle: '', lines: [{ speaker: 'PlayByPlay', style: 'explosive', text: 'Lewis wires it home!' }] },
                    { id: 'period-1-end', title: 'P1', subtitle: '', lines: [{ speaker: 'Color', style: 'calm', text: 'Tighten up.' }] },
                    { id: 'outro', title: 'Final', subtitle: '', lines: [{ speaker: 'PlayByPlay', style: 'warm', text: 'Goodnight.' }] },
                  ],
                }),
              },
            ],
          }),
        };
      },
    });
    assert.equal(script1.usedVideoAnalysis, true);
    assert.equal(script1.analyzedClipsCount, 1);
    assert.ok(Array.isArray(capturedBody.input));
    assert.ok(capturedBody.input.some((part) => part.type === 'video' && part.mime_type === 'video/mp4' && part.data.length > 100));

    // 2. If multimodal call fails with HTTP 400, falls back automatically to text-only on the same model
    let callNum = 0;
    const script2 = await generateCommentaryScript({
      project,
      plan,
      videoPath: rawVideo,
      cacheDir: path.join(tmpDir, 'cache'),
      ffmpegBin,
      rootDir: tmpDir,
      fetchImpl: async (url, init) => {
        callNum++;
        const payload = JSON.parse(init.body);
        if (Array.isArray(payload.input)) {
          return { ok: false, status: 400, text: async () => 'video unsupported' };
        }
        assert.match(payload.input, /"hasAttachedVideoClip": false/);
        assert.doesNotMatch(payload.input, /"hasAttachedVideoClip": true/);
        return {
          ok: true,
          json: async () => ({
            outputs: [
              {
                type: 'text',
                text: JSON.stringify({
                  segments: [
                    { id: 'goal-1', title: 'Goal!', subtitle: '', lines: [{ speaker: 'PlayByPlay', style: 'exciting', text: 'Scores!' }] },
                  ],
                }),
              },
            ],
          }),
        };
      },
    });
    assert.equal(callNum, 2);
    assert.equal(script2.usedVideoAnalysis, false);
    assert.equal(script2.analyzedClipsCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Studio server serves Highlights UI, compiles inline script, and handles Highlights APIs', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-studio-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.mkdirSync(path.join(rootDir, '.auth'), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, '.auth', 'ai.json'),
    JSON.stringify({
      providers: [{ provider: 'google_ai_studio', apiKey: 'studio-test-key', priority: 1, models: ['gemini-4-hydrogen'] }],
    })
  );

  const id = '999055';
  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'dummy-video-bytes');
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.meta.json`),
    JSON.stringify({
      date: '2026-12-07',
      teams: 'Sk8Balls vs Kodiaks',
      leftTeam: 'Kodiaks',
      rightTeam: 'Sk8Balls',
    })
  );
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.plan.json`),
    JSON.stringify({
      input: path.join(downloadsDir, `${id}.mp4`),
      duration: 3600,
      segments: [{ start: 60, end: 1200 }],
      goals: [{ score: '0-1', scoringSide: 'right', team: 'Sk8Balls', rawTime: 300, scorer: 'Jerry Petrolito' }],
    })
  );

  const wavSample = makeSilentWavBuffer(0.3, 24000);
  let voiceSeq = 0;
  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/v1beta/voices')) {
        voiceSeq++;
        return {
          ok: true,
          json: async () => ({
            id: `voice_studio_${voiceSeq}`,
            sample_audio: { mime_type: 'audio/wav', data: wavSample.toString('base64') },
          }),
        };
      }
      if (String(url).endsWith('standings.json')) {
        return {
          ok: true,
          json: async () => [{ rank: 1, team: 'Sk8Balls', wins: 8, losses: 1, ties: 0, points: 16, last5: '5-0' }],
        };
      }
      return { ok: true, status: 200, json: async () => ({ schema: 'games-v1', season: 15, games: [] }) };
    },
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  // 1. Check main Studio HTML still compiles cleanly
  const rootHtml = await (await fetch(studio.url)).text();
  const rootScript = rootHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
  new Function(rootScript);
  const bootMatch = rootScript.match(/const BOOT = (\{[\s\S]*?\});\n/);
  const boot = JSON.parse(bootMatch[1]);
  const token = boot.token;

  // 2. Redirect /game/:id/highlights -> /game/:id/highlights/
  const redirRes = await fetch(`${studio.url}game/${id}/highlights`, { redirect: 'manual' });
  assert.equal(redirRes.status, 302);
  assert.equal(redirRes.headers.get('location'), `/game/${id}/highlights/`);

  // 3. Highlights Studio HTML renders and inline script compiles cleanly
  const hlHtml = await (await fetch(`${studio.url}game/${id}/highlights/`)).text();
  const hlScripts = [...hlHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(hlScripts.length >= 1);
  new Function(hlScripts[0]);
  assert.ok(!hlHtml.includes("highlightsVideoUrl) + '?t='"));
  assert.ok(hlHtml.includes("highlightsVideoUrl) + '&t='"));
  assert.ok(hlHtml.includes('id="modeSwitcherHost"'));
  assert.ok(hlHtml.includes('Local Only (No AI)'));
  assert.ok(hlHtml.includes('AI Commentary'));
  assert.ok(hlHtml.includes('<details class="accordion"'));
  const renderTabIdx = hlHtml.indexOf('// Render & Watch tab');
  const upscaleIdx = hlHtml.indexOf('id="setUpscale"');
  assert.ok(renderTabIdx !== -1 && upscaleIdx > renderTabIdx, 'expected #setUpscale inside Render & Watch tab');

  // 3b. Video endpoint serves .highlights.mp4 (not .edited.mp4) when kind=highlights&t=...
  fs.writeFileSync(path.join(downloadsDir, `${id}.edited.mp4`), 'edited-video-payload');
  fs.writeFileSync(path.join(downloadsDir, `${id}.highlights.mp4`), 'highlights-video-payload');
  fs.writeFileSync(path.join(downloadsDir, `${id}.highlights.chapters.txt`), '00:00 Pre-Game Intro\n');
  fs.writeFileSync(path.join(downloadsDir, `${id}.short-goal-1.mp4`), 'short-video-payload');
  const hlStreamRes = await fetch(`${studio.url}api/games/${id}/video?kind=highlights&t=12345`);
  assert.equal(hlStreamRes.status, 200);
  assert.equal(await hlStreamRes.text(), 'highlights-video-payload');

  const shortBadRes = await fetch(`${studio.url}api/games/${id}/highlights/short/..evil.mp4`);
  assert.equal(shortBadRes.status, 400);
  const shortOkRes = await fetch(`${studio.url}api/games/${id}/highlights/short/${id}.short-goal-1.mp4`);
  assert.equal(shortOkRes.status, 200);
  assert.equal(await shortOkRes.text(), 'short-video-payload');

  // 4. GET & POST /api/games/:id/highlights
  const getRes = await (await fetch(`${studio.url}api/games/${id}/highlights`)).json();
  assert.equal(getRes.project.gameId, id);
  const estimateRes = await fetch(studio.url + 'api/games/' + id + '/highlights/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token },
    body: JSON.stringify({ project: getRes.project }),
  });
  assert.equal(estimateRes.status, 200);
  const estimate = await estimateRes.json();
  assert.ok(estimate.voiceUsd > 0 && estimate.scriptUsd > 0);
  assert.equal(estimate.calls, 3);
  assert.equal(getRes.project.moments.length, 1);
  assert.match(getRes.highlightsChaptersText, /00:00 Pre-Game Intro/);
  assert.equal(getRes.shorts.length, 1);
  assert.equal(getRes.shorts[0].momentId, 'goal-1');

  getRes.project.moments.push({
    id: 'm-hit-1',
    source: 'manual',
    type: 'hit',
    included: true,
    rawTime: 450,
    period: 1,
    team: 'Sk8Balls',
    player: 'Zakhar Kleyman',
    note: 'Solid hip check',
    leadSec: 6,
    tailSec: 4,
    siren: false,
  });

  const saveRes = await fetch(`${studio.url}api/games/${id}/highlights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token },
    body: JSON.stringify({ project: getRes.project }),
  });
  assert.equal(saveRes.status, 200);
  const savedJson = await saveRes.json();
  assert.equal(savedJson.project.moments.length, 2);

  // 5. Standings fills the form without overwriting the saved project.
  const projectFile = path.join(downloadsDir, id + '.highlights.json');
  const beforeStandings = fs.readFileSync(projectFile, 'utf8');
  const standRes = await fetch(`${studio.url}api/games/${id}/highlights/standings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token },
    body: JSON.stringify({ ourTeam: 'Sk8Balls' }),
  });
  assert.equal(standRes.status, 200);
  const standJson = await standRes.json();
  assert.match(standJson.summaryText, /Sk8Balls: #1 in standings/);

  assert.equal(fs.readFileSync(projectFile, 'utf8'), beforeStandings);

  // 6. Generate a preview with authenticated POST, then read its audio.
  const hornEndpoint = studio.url + 'api/games/' + id + '/highlights/horn';
  assert.equal((await fetch(hornEndpoint)).status, 404);
  const horn = await fetch(hornEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token },
    body: JSON.stringify({ sirenFile: '' }),
  });
  assert.equal(horn.status, 200);
  const hornUrl = new URL((await horn.json()).audioUrl, studio.url);
  const hornRes = await fetch(hornUrl);
  assert.equal(hornRes.status, 200);
  assert.equal(hornRes.headers.get('content-type'), 'audio/wav');
  const hornBuf = Buffer.from(await hornRes.arrayBuffer());
  assert.equal(hornBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.ok(hornBuf.length > 5000);
  const partial = await fetch(hornUrl, { headers: { Range: 'bytes=0-3' } });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), 'RIFF');

  // 7. POST /api/games/:id/highlights/design-voices + GET voice-sample
  const dvRes = await fetch(`${studio.url}api/games/${id}/highlights/design-voices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': token },
    body: JSON.stringify({ ttsModel: 'gemini-3.8-flash-tts' }),
  });
  assert.equal(dvRes.status, 200);
  const dvJson = await dvRes.json();
  assert.equal(dvJson.voices.playByPlay.id, 'voice_studio_1');
  assert.equal(dvJson.voices.color.id, 'voice_studio_2');
  const sampleRes = await fetch(`${studio.url.replace(/\/$/, '')}${dvJson.sampleUrls.playByPlay}`);
  assert.equal(sampleRes.status, 200);
  assert.equal(sampleRes.headers.get('content-type'), 'audio/wav');
});

test('replaceFileSafely closes active video streams and replaces an existing file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-replace-stream-'));
  const destPath = path.join(tmpDir, '131036.highlights.mp4');
  const stagingPath = path.join(tmpDir, '.tmp-131036.mp4');
  fs.writeFileSync(destPath, Buffer.alloc(2 * 1024 * 1024, 0x41));
  const newBytes = Buffer.from('NEW_HIGHLIGHTS_MP4_PAYLOAD');
  fs.writeFileSync(stagingPath, newBytes);

  const server = http.createServer((req, res) => {
    streamVideoWithRanges(req, res, destPath);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  let clientReq;
  try {
    await new Promise((resolve, reject) => {
      clientReq = http.get({ host: '127.0.0.1', port, path: '/video' }, (res) => {
        res.on('error', () => {});
        res.once('data', () => {
          res.pause();
          resolve();
        });
      });
      clientReq.on('error', () => {});
      clientReq.once('error', reject);
    });

    await replaceFileSafely(stagingPath, destPath, { closeStreams: closeVideoStreamsForPath });
    assert.equal(fs.existsSync(stagingPath), false);
    assert.deepEqual(fs.readFileSync(destPath), newBytes);
  } finally {
    try { clientReq?.destroy(); } catch {}
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('replaceFileSafely retries a locked file and preserves it if replacement fails', async () => {
  const opts = { retryDelays: [1, 1], closeStreams: async () => {} };
  const locked = () => Object.assign(new Error('busy'), { code: 'EPERM' });
  let renameCalls = 0;
  let destructiveCalls = 0;
  const guard = async () => { destructiveCalls++; };
  await replaceFileSafely('staging.mp4', 'dest.mp4', {
    ...opts,
    fsPromises: {
      async rename() {
        if (++renameCalls < 3) throw locked();
      },
      rm: guard,
      copyFile: guard,
    },
  });
  assert.equal(renameCalls, 3);

  await assert.rejects(
    replaceFileSafely('staging.mp4', '131036.highlights.mp4', {
      ...opts,
      fsPromises: {
        async rename() { throw locked(); },
        rm: guard,
        copyFile: guard,
      },
    }),
    /Could not overwrite 131036\.highlights\.mp4.*Close any video player/
  );
  assert.equal(destructiveCalls, 0);
});

test('includeBookendClips defaults off in local-only mode, respects overrides, and keeps chapters starting at 00:00', () => {
  assert.equal(normalizeHighlightSettings({ commentaryMode: 'none' }).includeBookendClips, false);
  assert.equal(normalizeHighlightSettings({ commentaryMode: 'duo' }).includeBookendClips, true);
  assert.equal(normalizeHighlightSettings({ commentaryMode: 'solo' }).includeBookendClips, true);
  assert.equal(normalizeHighlightSettings({ commentaryMode: 'none', includeBookendClips: true }).includeBookendClips, true);
  assert.equal(normalizeHighlightSettings({ commentaryMode: 'duo', includeBookendClips: false }).includeBookendClips, false);

  const plan = {
    date: '2026-12-07',
    teams: 'Sk8Balls vs Kodiaks',
    duration: 3600,
    segments: [
      { start: 100, end: 1200 },
      { start: 1300, end: 2400 },
    ],
    goals: [{ score: '0-1', scoringSide: 'right', team: 'Sk8Balls', rawTime: 200, scorer: 'Corrigan Lewis' }],
  };
  const project = buildInitialHighlightsProject({ id: 'bk', plan, settings: { commentaryMode: 'none' } });
  const localTimeline = buildHighlightTimeline(project, plan);
  assert.deepEqual(
    localTimeline.map((item) => item.id),
    ['goal-1']
  );

  const chaptersLocal = buildHighlightChaptersText(localTimeline, [13], 0.6);
  assert.equal(chaptersLocal, '00:00 Goal - Sk8Balls (1-0) - Corrigan Lewis\n');

  project.settings.includeBookendClips = true;
  const withBookends = buildHighlightTimeline(project, plan);
  assert.deepEqual(
    withBookends.map((item) => item.id),
    ['intro', 'goal-1', 'period-1-end', 'outro']
  );
});

test('computeHeadToHeadSummary and fetchLeagueStandingsContext report accurate pre-game season series strictly before gameDate', async () => {
  const games = [
    { num: 1, date: '2026-10-12', away: 'Sk8Balls', home: 'Kodiaks', awayScore: 6, homeScore: 2, extra: '' },
    { num: 2, date: '2026-11-09', away: 'Kodiaks', home: 'Sk8Balls', awayScore: 4, homeScore: 3, extra: 'OT' },
    { num: 3, date: '2026-12-07', away: 'Sk8Balls', home: 'Kodiaks', awayScore: 5, homeScore: 1, extra: '' }, // target game day - excluded
    { num: 4, date: '2026-12-14', away: 'Sk8Balls', home: 'Kodiaks', awayScore: 2, homeScore: 0, extra: '' }, // future - excluded
  ];

  const h2h = computeHeadToHeadSummary(games, 'Sk8Balls', 'Kodiaks', '2026-12-07');
  assert.equal(h2h.gamesPlayed, 2);
  assert.equal(h2h.awayWins, 1);
  assert.equal(h2h.homeWins, 1);
  assert.match(h2h.summaryLine, /^Season series: Tied 1-1 \(Sk8Balls 6-2 on 2026-10-12; Kodiaks 4-3 OT on 2026-11-09\)$/);

  const firstMeeting = computeHeadToHeadSummary(games, 'Sk8Balls', 'Whalers', '2026-12-07');
  assert.equal(firstMeeting.gamesPlayed, 0);
  assert.equal(firstMeeting.summaryLine, 'Season series: First meeting this season.');

  const ctx = await fetchLeagueStandingsContext({
    siteUrl: 'https://league.example/',
    awayTeam: 'Sk8Balls',
    homeTeam: 'Kodiaks',
    ourTeam: 'Sk8Balls',
    gameDate: '2026-12-07',
    fetchImpl: async (url) => {
      if (url.endsWith('games.json')) return { ok: true, json: async () => ({ schema: 'games-v1', games }) };
      return { ok: false };
    },
  });
  assert.equal(ctx.isHistorical, true);
  assert.equal(ctx.asOfDate, '2026-12-07');
  assert.match(ctx.summaryText, /Standings entering 2026-12-07:/);
  assert.match(ctx.summaryText, /Season series: Tied 1-1/);
  assert.doesNotMatch(ctx.summaryText, /on 2026-12-07|2026-12-14/);
});

test('rewriteCommentarySegment and Studio /highlights/rewrite-segment update only the target segment with optional instruction', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-rewrite-'));
  const downloadsDir = path.join(tmpDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.writeFileSync(path.join(tmpDir, '.env'), 'GEMINI_API_KEY=test-gem-key\nTEAM_NAME=Sk8Balls\n');

  const id = '131036';
  const plan = {
    date: '2026-12-07',
    teams: 'Sk8Balls vs Kodiaks',
    duration: 3600,
    segments: [{ start: 100, end: 1200 }],
    goals: [{ score: '0-1', scoringSide: 'right', team: 'Sk8Balls', rawTime: 220, scorer: 'Corrigan Lewis' }],
  };
  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'dummy');
  fs.writeFileSync(path.join(downloadsDir, `${id}.meta.json`), JSON.stringify({ watchId: id, date: '2026-12-07', teams: 'Sk8Balls vs Kodiaks' }));
  fs.writeFileSync(path.join(downloadsDir, `${id}.plan.json`), JSON.stringify(plan));

  const project = buildInitialHighlightsProject({ id, plan, teamOverride: 'Sk8Balls' });
  project.script = {
    generatedAt: '2026-12-08T00:00:00Z',
    provider: 'google_ai_studio',
    model: 'gemini-4-hydrogen',
    segments: [
      { id: 'intro', title: 'Sk8Balls vs Kodiaks', subtitle: 'Open', lines: [{ speaker: 'PlayByPlay', style: 'upbeat', text: 'Original intro.' }] },
      { id: 'goal-1', title: 'GOAL · Sk8Balls', subtitle: '1-0', lines: [{ speaker: 'PlayByPlay', style: 'excited', text: 'Original goal call.' }] },
    ],
  };
  fs.writeFileSync(path.join(downloadsDir, `${id}.highlights.json`), JSON.stringify(project));

  const seenBodies = [];
  const fetchMock = async (url, init) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      const parsedBody = JSON.parse(init.body);
      seenBodies.push(parsedBody);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    id: 'wrong-id-ignored',
                    title: 'GOAL · Sk8Balls · Lewis',
                    subtitle: 'Breakaway finish',
                    lines: [
                      { speaker: 'PlayByPlay', style: 'explosive', text: 'Lewis breaks in alone — roofs it top shelf!' },
                      { speaker: 'Color', style: 'analytical', text: 'Pure breakaway speed right through the slot.' },
                    ],
                  }),
                },
              ],
            },
          ],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ schema: 'games-v1', games: [] }) };
  };

  try {
    const direct = await rewriteCommentarySegment({
      project,
      plan,
      segmentId: 'goal-1',
      instruction: 'Mention the breakaway',
      rootDir: tmpDir,
      fetchImpl: fetchMock,
    });
    assert.equal(direct.segment.id, 'goal-1');
    assert.equal(direct.segment.lines.length, 2);
    assert.match(direct.segment.lines[0].text, /top shelf/);
    assert.match(JSON.stringify(seenBodies[0]), /Mention the breakaway/);

    const studio = await startStudioServer({
      port: 0,
      explicitPort: true,
      openInBrowser: false,
      rootDir: tmpDir,
      downloadsDir,
      fetchImpl: fetchMock,
    });
    try {
      const res = await fetch(`${studio.url}api/games/${id}/highlights/rewrite-segment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
        body: JSON.stringify({
          project,
          segmentId: 'goal-1',
          instruction: 'Mention the breakaway',
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.segment.id, 'goal-1');
      assert.equal(data.project.script.segments[0].lines[0].text, 'Original intro.');
      assert.match(data.project.script.segments[1].lines[0].text, /top shelf/);

      const saved = JSON.parse(fs.readFileSync(path.join(downloadsDir, `${id}.highlights.json`), 'utf8'));
      assert.equal(saved.script.segments[0].lines[0].text, 'Original intro.');
      assert.match(saved.script.segments[1].lines[0].text, /top shelf/);
    } finally {
      await studio.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Studio startup cleans abandoned highlight render and short temp staging files older than 24h', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-cleanup-'));
  const downloadsDir = path.join(tmpDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const deadPid = 999991;
  const oldTime = new Date(Date.now() - 26 * 60 * 60 * 1000);
  const staleFiles = [
    `.tmp-highlights-render-pid${deadPid}.131036-${crypto.randomUUID()}.mp4`,
    `.tmp-highlights-render-pid${deadPid}.131036-${crypto.randomUUID()}.chapters.txt`,
    `.tmp-short-pid${deadPid}.131036-goal-1-${crypto.randomUUID()}.mp4`,
  ];
  const keepRecent = `.tmp-highlights-render-pid${deadPid}.131036-${crypto.randomUUID()}.mp4`;
  const keepLivePid = `.tmp-short-pid${process.pid}.131036-goal-1-${crypto.randomUUID()}.mp4`;

  for (const name of [...staleFiles, keepLivePid]) {
    const p = path.join(downloadsDir, name);
    fs.writeFileSync(p, 'tmp');
    fs.utimesSync(p, oldTime, oldTime);
  }
  fs.writeFileSync(path.join(downloadsDir, keepRecent), 'recent');

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir: tmpDir,
    downloadsDir,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ schema: 'games-v1', games: [] }) }),
  });

  try {
    for (const name of staleFiles) {
      assert.equal(fs.existsSync(path.join(downloadsDir, name)), false, `expected stale file removed: ${name}`);
    }
    assert.equal(fs.existsSync(path.join(downloadsDir, keepRecent)), true, 'recent temp file should be kept');
    assert.equal(fs.existsSync(path.join(downloadsDir, keepLivePid)), true, 'live PID temp file should be kept');
  } finally {
    await studio.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Highlights YouTube upload prefixes [Highlights], uses highlights chapters, preserves full-game URL, and works in Studio API + UI', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-hl-upload-'));
  const downloadsDir = path.join(tmpDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const id = '131036';
  const planPath = path.join(downloadsDir, `${id}.plan.json`);
  const metaPath = path.join(downloadsDir, `${id}.meta.json`);
  const hlVideoPath = path.join(downloadsDir, `${id}.highlights.mp4`);
  const hlChaptersPath = path.join(downloadsDir, `${id}.highlights.chapters.txt`);

  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'raw-video');
  fs.writeFileSync(path.join(downloadsDir, `${id}.edited.mp4`), 'edited-video');
  fs.writeFileSync(hlVideoPath, 'highlights-video');
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), '00:00 Full Game Start\n05:00 Full Game Goal\n');
  fs.writeFileSync(hlChaptersPath, '00:00 Pre-Game Intro\n00:12 Goal - Sk8Balls (1-0) - Lewis\n');
  fs.writeFileSync(planPath, JSON.stringify({ date: '2026-12-07', teams: 'Sk8Balls vs Kodiaks', duration: 3600, segments: [], goals: [] }));
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      watchId: id,
      date: '2026-12-07',
      teams: 'Sk8Balls vs Kodiaks',
      youtubeVideoId: 'fullGame123',
      youtubeUrl: 'https://www.youtube.com/watch?v=fullGame123',
      uploadSettings: { title: '2026-12-07 - Sk8Balls vs Kodiaks', privacy: 'unlisted', extraDescription: 'Full game' },
    })
  );

  // 1. CLI resolveMetadata + saveYoutubeMetadata
  const parsedArgs = parseUploadArgs([hlVideoPath, '--target', 'highlights', '--manual']);
  assert.equal(parsedArgs.target, 'highlights');
  const resolved = resolveUploadMetadata(hlVideoPath, parsedArgs);
  assert.equal(resolved.isHighlights, true);
  assert.equal(resolved.title, '[Highlights] 2026-12-07 Sk8Balls vs Kodiaks');
  assert.equal(path.resolve(resolved.chaptersPath), path.resolve(hlChaptersPath));
  assert.match(resolved.description, /00:00 Pre-Game Intro/);

  saveYoutubeMetadata(metaPath, {
    youtubeUrl: 'https://youtu.be/hlClip99999',
    uploadSettings: { title: '[Highlights] Custom', privacy: 'public', extraDescription: 'Top moments' },
    isHighlights: true,
  });
  const afterMetaSave = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  assert.equal(afterMetaSave.youtubeUrl, 'https://www.youtube.com/watch?v=fullGame123');
  assert.equal(afterMetaSave.highlightsYoutubeUrl, 'https://www.youtube.com/watch?v=hlClip99999');
  assert.equal(afterMetaSave.highlightsYoutubeVideoId, 'hlClip99999');
  assert.equal(afterMetaSave.highlightsUploadSettings.title, '[Highlights] Custom');

  // Reset highlights Youtube keys cleanly for Studio endpoint & UI tests
  delete afterMetaSave.highlightsYoutubeUrl;
  delete afterMetaSave.highlightsYoutubeVideoId;
  delete afterMetaSave.highlightsUploadSettings;
  fs.writeFileSync(metaPath, JSON.stringify(afterMetaSave));

  // Configure mock YouTube OAuth files so API upload button is enabled in UI test
  const authDir = path.join(tmpDir, '.auth');
  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(path.join(authDir, 'youtube-client.json'), JSON.stringify({ installed: { client_id: 'cid', client_secret: 'csec' } }));
  fs.writeFileSync(path.join(authDir, 'youtube-token.json'), JSON.stringify({ access_token: 'tok', refresh_token: 'rtok' }));

  const startedJobs = [];
  const mockJobManager = {
    assertIdle() {},
    subscribe() { return () => {}; },
    getSnapshot() { return { activeJob: null, recentJobs: [] }; },
    start(opts) {
      const job = { id: 'hl-up-1', type: opts.type, gameId: opts.gameId, label: opts.label, status: 'running', logs: [] };
      startedJobs.push(opts);
      return job;
    },
    disposeAll() {},
  };

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir: tmpDir,
    downloadsDir,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ schema: 'games-v1', games: [] }) }),
    jobManager: mockJobManager,
  });

  try {
    const detailRes = await fetch(`${studio.url}api/games/${id}`);
    const detail = await detailRes.json();
    assert.equal(detail.suggestedTitle, '2026-12-07 - Sk8Balls vs Kodiaks');
    assert.equal(detail.suggestedHighlightsTitle, '[Highlights] 2026-12-07 - Sk8Balls vs Kodiaks');
    assert.equal(detail.highlightsVideoPath, hlVideoPath);
    assert.match(detail.highlightsChaptersText, /00:00 Pre-Game Intro/);

    // Save highlights YouTube URL manually — must keep full-game youtubeUrl intact
    const ytRes = await fetch(`${studio.url}api/games/${id}/youtube-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
      body: JSON.stringify({
        target: 'highlights',
        youtubeUrl: 'https://youtu.be/hlVidAbCd12',
        title: '[Highlights] 2026-12-07 - Sk8Balls vs Kodiaks',
        privacy: 'public',
        chaptersText: '00:00 Intro\n00:10 Goal 1\n',
      }),
    });
    const ytData = await ytRes.json();
    assert.equal(ytRes.status, 200);
    assert.equal(ytData.target, 'highlights');
    assert.equal(ytData.highlightsYoutubeUrl, 'https://www.youtube.com/watch?v=hlVidAbCd12');

    const metaCheck = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.equal(metaCheck.youtubeUrl, 'https://www.youtube.com/watch?v=fullGame123');
    assert.equal(metaCheck.highlightsYoutubeUrl, 'https://www.youtube.com/watch?v=hlVidAbCd12');

    // Trigger highlights API upload
    const upRes = await fetch(`${studio.url}api/games/${id}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
      body: JSON.stringify({
        target: 'highlights',
        title: '[Highlights] 2026-12-07 - Sk8Balls vs Kodiaks',
        privacy: 'unlisted',
        extraDescription: 'Game highlights',
        chaptersText: '00:00 Intro\n00:10 Goal 1\n',
      }),
    });
    const upData = await upRes.json();
    assert.equal(upRes.status, 200);
    assert.equal(upData.target, 'highlights');
    assert.equal(startedJobs.length, 1);
    assert.equal(startedJobs[0].label, 'Sharing highlights on YouTube');
    assert.equal(startedJobs[0].args[0], hlVideoPath);
    assert.ok(startedJobs[0].args.includes('--target'));
    assert.ok(startedJobs[0].args.includes('highlights'));
    assert.ok(startedJobs[0].args.includes(hlChaptersPath));

    // Studio UI VM check: switching target to highlights loads [Highlights] title and highlights chapters
    const htmlRes = await fetch(studio.url);
    const html = await htmlRes.text();
    const scriptMatch = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/i);
    assert.ok(scriptMatch, 'Studio UI script block missing');

    const makeEl = (elId) => ({ id: elId, value: '', checked: false, style: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, setAttribute() {}, getAttribute() { return null; } });
    const staticEls = new Map(['btnTheme', 'btnRefreshAll', 'btnShutdown', 'globalAlert', 'mainView', 'doneOverlay', 'navGames', 'navSetup', 'ssePill', 'activeJobPill'].map((k) => [k, makeEl(k)]));
    let mainHtml = '';
    let dynamicEls = new Map();
    const parseControls = (markup) => {
      const m = new Map();
      const dec = (v) => String(v ?? '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      for (const hit of markup.matchAll(/<input\b([^>]*)>/gi)) {
        const idM = hit[1].match(/\bid="([^"]*)"/i);
        const valM = hit[1].match(/\bvalue="([^"]*)"/i);
        const target = hit[1].match(/\bdata-upload-target="([^"]*)"/i)?.[1];
        if (idM) m.set(idM[1], { id: idM[1], value: valM ? dec(valM[1]) : '', style: {}, dataset: { uploadTarget: target } });
      }
      for (const hit of markup.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
        const idM = hit[1].match(/\bid="([^"]*)"/i);
        if (idM) m.set(idM[1], { id: idM[1], value: dec(hit[2]), style: {} });
      }
      for (const hit of markup.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
        const idM = hit[1].match(/\bid="([^"]*)"/i);
        if (idM) m.set(idM[1], { id: idM[1], value: 'unlisted', style: {} });
      }
      return m;
    };
    Object.defineProperty(staticEls.get('mainView'), 'innerHTML', {
      get() { return mainHtml; },
      set(v) { mainHtml = String(v ?? ''); dynamicEls = parseControls(mainHtml); },
    });
    const sandbox = {
      URL,
      Object,
      Array,
      Map,
      Set,
      Promise,
      Date,
      Math,
      Number,
      String,
      Boolean,
      JSON,
      AbortController,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      encodeURIComponent,
      decodeURIComponent,
      console,
      localStorage: { getItem: () => null, setItem() {} },
      navigator: { clipboard: { writeText: async () => {} } },
      EventSource: class { addEventListener() {} },
      fetch: async (u, opts) => {
        const abs = new URL(u, studio.url).toString();
        const headers = Object.assign({}, opts?.headers || {});
        if (opts?.method === 'POST' && !headers['X-Studio-Token']) headers['X-Studio-Token'] = studio.token;
        return fetch(abs, { ...opts, headers });
      },
      window: null,
      document: {
        documentElement: { setAttribute() {} },
        getElementById: (elId) => staticEls.get(elId) || dynamicEls.get(elId) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        createElement: () => makeEl('tmp'),
        body: { appendChild() {}, removeChild() {} },
      },
      location: { hash: `#/game/${id}/upload/highlights`, reload() {} },
    };
    sandbox.window = sandbox;
    sandbox.window.location = sandbox.location;
    sandbox.window.addEventListener = () => {};
    sandbox.window.scrollTo = () => {};
    sandbox.window.history = { replaceState() {} };

    vm.runInNewContext(scriptMatch[1], sandbox);
    for (let i = 0; i < 40 && !mainHtml.includes('Upload Highlights to YouTube'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.match(mainHtml, /Upload Highlights to YouTube/);
    assert.equal(sandbox.document.getElementById('ytTitle')?.value, '[Highlights] 2026-12-07 - Sk8Balls vs Kodiaks');
    assert.match(sandbox.document.getElementById('ytChaptersText')?.value || '', /00:00 Intro/);

    sandbox.document.getElementById('ytTitle').value = 'Highlights draft';
    sandbox.setUploadTarget(id, 'full');
    await sandbox.render();
    assert.equal(sandbox.location.hash, '#/game/' + id + '/upload');
    assert.doesNotMatch(mainHtml, /Upload Highlights to YouTube/);
    assert.notEqual(sandbox.document.getElementById('ytTitle').value, 'Highlights draft');
    sandbox.document.getElementById('ytTitle').value = 'Full game draft';
    sandbox.setUploadTarget(id, 'highlights');
    await sandbox.render();
    assert.equal(sandbox.document.getElementById('ytTitle').value, 'Highlights draft');
    sandbox.setUploadTarget(id, 'full');
    await sandbox.render();
    assert.equal(sandbox.document.getElementById('ytTitle').value, 'Full game draft');
  } finally {
    await studio.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
