import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { probeVideo, resolveBinary, runCommand } from '../src/ffmpeg.mjs';
import {
  buildHighlightTimeline, buildInitialHighlightsProject, syncMomentsFromPlan,
  estimateHighlights, timelineForVideo, enrichTimelineMomentsContext, wrapPcm16AsWav,
  computeTtsCacheHash, renderHighlightsVideo, resolveTargetPaths,
} from '../src/highlights.mjs';
import { autoSyncEnabled, goalCallTiming, scriptSignature, broadcastFilters, pruneClipCache } from '../src/highlight-production.mjs';
import { pickAudioPeaks, scanHighlightAudio } from '../src/highlight-suggestions.mjs';

const plan = {
  teams: 'Foxes vs Bears',
  segments: [{ start: 100, end: 400 }, { start: 500, end: 800 }], transitionSec: 1,
  goals: [140, 270, 560, 600].map((rawTime, i) => ({
    rawTime, scorer: i === 3 ? 'Pat' : 'Chris', team: i === 3 ? 'Bears' : 'Foxes',
    score: i === 3 ? '1-3' : '0-' + (i+1), scoringSide: i === 3 ? 'left' : 'right',
  })),
};
function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-production-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('hidden goals still contribute to scores, before/after context and hat tricks', () => {
  const project = buildInitialHighlightsProject({ plan });
  project.moments[0].included = project.moments[3].included = false;
  const items = buildHighlightTimeline(project, plan);
  assert.deepEqual(items.filter(i => i.moment).map(i => i.id), ['goal-2','goal-3']);
  assert.equal(items[1].scoreBefore.away, 1);
  assert.equal(items.at(-1).homeScore, 1);
  assert.equal(enrichTimelineMomentsContext(items).get('goal-3').milestone, 'HAT TRICK!');
  const edited = timelineForVideo(items, plan, '123.edited.mp4');
  const goal = edited.find(i => i.id === 'goal-3');
  assert.equal(goal.moment.rawTime, 359);
  assert.equal(goal.rawStart, 351);
  assert.equal(goal.segStart, 299);
  assert.equal(project.moments[2].rawTime, 560);
});

test('deletion, insertion and small timestamp edits preserve the correct goal and script', () => {
  const project = buildInitialHighlightsProject({ plan });
  project.moments[1].note = 'keep';
  project.script.segments = project.moments.map(m => ({ id: m.id, lines: [{ text: String(m.rawTime) }] }));
  const updated = syncMomentsFromPlan(project, { ...plan, goals: [
    { ...plan.goals[1], rawTime: 272 }, { ...plan.goals[0], rawTime: 350 }, ...plan.goals.slice(2),
  ] });
  assert.equal(updated.moments[0].note, 'keep');
  assert.equal(updated.moments[0].id, 'goal-2');
  assert.equal(updated.moments[1].id, 'goal-5');
  assert.equal(updated.script.segments[0].lines[0].text, '270');
  assert.ok(!updated.script.segments.some(s => s.id === 'goal-1'));
});

test('projects saved with an experimental writer keep their script with Gemini clips and voice off', () => {
  const project = buildInitialHighlightsProject({ plan });
  project.settings.scriptProvider = 'local';
  project.settings.localProvider = 'magnitude';
  project.settings.localModel = 'local-model';
  project.settings.localVision = false;
  delete project.settings.voiceProvider;
  project.script = { provider: 'magnitude', segments: [{ id: 'goal-1', lines: [{ text: 'Saved goal call' }] }] };

  const migrated = syncMomentsFromPlan(project, plan);
  assert.equal(migrated.settings.analyzeClipsWithAi, false);
  assert.equal(migrated.settings.voiceProvider, 'none');
  assert.equal(migrated.settings.scriptProvider, undefined);
  assert.equal(migrated.settings.localModel, undefined);
  assert.equal(migrated.script.segments[0].lines[0].text, 'Saved goal call');
  assert.equal(migrated.script.provider, 'magnitude');
});

test('goal resync normalizes team aliases, backfills source metadata, and omits unknown scorers from milestones', () => {
  const original = { ...plan, goals: [{ rawTime: 140, team: 'Skateballs', scorer: 'Sam' }] };
  const project = buildInitialHighlightsProject({ plan: original, settings: { commentaryMode: 'none' } });
  project.moments[0].note = 'Keep this edit';
  const corrected = { ...original, goals: [{ rawTime: 142, team: 'Sk8balls', scorer: 'sam', jersey: '28' }] };
  const synced = syncMomentsFromPlan(project, corrected);
  assert.equal(synced.moments[0].id, 'goal-1');
  assert.equal(synced.moments[0].note, 'Keep this edit');
  assert.equal(synced.moments[0].jersey, '28');
  const unnamed = { ...plan, goals: [150, 160, 170].map(rawTime => ({ team: 'Foxes', rawTime })) };
  const timeline = buildHighlightTimeline(buildInitialHighlightsProject({ plan: unnamed }), unnamed);
  const goal = timeline.filter(item => item.moment).at(-1);
  assert.equal(goal.moment.playerGoalNumber, undefined);
  assert.ok(!broadcastFilters(goal, 480, 270, 12, false).join().includes('HAT TRICK'));
});

test('automatic timing uses a turn pause and protects manual offsets', () => {
  const pcm = Buffer.alloc(10 * 48000);
  for (let t = 0; t < 10 * 24000; t++) {
    if (t < 5 * 24000 || t >= 6 * 24000) pcm.writeInt16LE(1000, t * 2);
  }
  const timing = goalCallTiming([
    { speaker: 'PlayByPlay', text: 'A pass straight to Chris, he shoots, SCORES! What a goal!' },
    { speaker: 'Color', text: 'Look at this pass! Straight through the slot.' },
  ], 10, wrapPcm16AsWav(pcm));
  assert.equal(timing.analystStart, 6);
  assert.ok(timing.lead > 2 && timing.lead < 5);
  assert.equal(autoSyncEnabled({ commOffsetSec: -1.5 }), true);
  assert.equal(autoSyncEnabled({ commOffsetSec: -3 }), false);
  assert.equal(autoSyncEnabled({ autoSync: false, commOffsetSec: -1.5 }), false);
  assert.equal(autoSyncEnabled({ autoSync: true, commOffsetSec: -3 }), true);
});

test('local suggestions suppress goal reactions, period horns and repeat peaks', () => {
  const levels = Array(600).fill(-40);
  for (const i of [40, 103, 110, 299, 400]) levels[i] = -22;
  levels[108] = -10;
  assert.deepEqual(pickAudioPeaks(levels, plan, true).map(p => p.rawTime), [208.5]);
});

test('estimate tracks stale scripts, cached voices and local mode without network access', t => {
  const cacheDir = workspace(t);
  const project = buildInitialHighlightsProject({ plan, settings: { includeBookendClips: false } });
  const lines = [{ text: 'Shoots and scores!', style: 'urgent', speaker: 'PlayByPlay' }];
  project.script.segments = buildHighlightTimeline(project, plan).map(i => ({ id: i.id, lines, sourceSignature: scriptSignature(i, project) }));
  const estimate = () => estimateHighlights({ project, plan, cacheDir });
  assert.equal(estimate().calls, 1);
  assert.ok(estimate().voiceUsd > 0 && estimate().scriptUsd > 0);
  const hash = computeTtsCacheHash({ ...project.settings, lines });
  fs.writeFileSync(path.join(cacheDir, 'tts-' + hash + '.wav'), wrapPcm16AsWav(Buffer.alloc(48000)));
  assert.equal(estimate().voiceUsd, 0);
  project.moments[2].note = 'new information';
  assert.deepEqual(estimate().stale, ['goal-3']);
  project.settings.commentaryMode = 'none';
  assert.equal(estimate().scriptUsd, 0);
  assert.equal(estimate().calls, 0);
});

test('cache pruning preserves active clips, recent previews and unrelated assets', t => {
  const dir = workspace(t);
  const [active, old, recent, voice] = ['a'.repeat(32) + '.mp4', 'b'.repeat(32) + '.mp4', 'c'.repeat(32) + '.mp4', 'voice.wav']
    .map(name => path.join(dir, name));
  for (const file of [active, old, recent, voice]) {
    fs.writeFileSync(file, 'media');
    if (file !== recent) fs.utimesSync(file, 1, 1);
  }
  pruneClipCache(dir, [active], 0);
  assert.ok(!fs.existsSync(old));
  for (const file of [active, recent, voice]) assert.ok(fs.existsSync(file));
});

test('FFmpeg preview reuses the clip across renders, invalidates framing, and local CLI honors --no-replay', async t => {
  const dir = workspace(t);
  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const inputPath = path.join(dir, '123.mp4');
  await runCommand(ffmpegBin, ['-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=25:duration=15',
    '-f','lavfi','-i','sine=frequency=440:duration=15','-c:v','libx264','-preset','ultrafast','-c:a','aac',inputPath]);
  const game = { ...plan, segments: [{start:0,end:15}], goals:[{...plan.goals[0], rawTime:8}] };
  assert.deepEqual(await scanHighlightAudio(ffmpegBin, inputPath, game), []);
  const project = buildInitialHighlightsProject({ plan: game, settings: { commentaryMode: 'none', broadcastGraphics: true } });
  const goal = project.moments[0];
  goal.clockTime = '11:30';
  goal.player = "O'Neil, #2 [test]";
  const item = buildHighlightTimeline(project, game)[0];
  assert.ok(broadcastFilters(item,480,270,12,false).join().includes('11\\:30'));
  const opts = { ffmpegBin, ffprobeBin, project, plan: game, inputPath, hwaccel:false,
    outPath:path.join(dir,'preview.mp4'), tempDir:path.join(dir,'work'), cacheDir:path.join(dir,'cache') };
  const files = () => fs.readdirSync(path.join(opts.cacheDir,'rendered'));
  await renderHighlightsVideo({ ...opts, previewId: goal.id });
  assert.equal(files().length,1);
  assert.equal(fs.existsSync(path.join(dir,'preview.chapters.txt')),false);
  const first = fs.statSync(path.join(opts.cacheDir,'rendered',files()[0])).mtimeMs;
  await renderHighlightsVideo(opts);
  assert.equal(fs.statSync(path.join(opts.cacheDir,'rendered',files()[0])).mtimeMs,first);
  goal.zoom = 1.6;
  await renderHighlightsVideo(opts);
  assert.equal(files().length,2);

  const silent = path.join(dir, 'silent.mp4');
  await runCommand(ffmpegBin, ['-v','error','-i',inputPath,'-c:v','copy','-an',silent]);
  const mov = path.join(dir, 'highlights.mov');
  await renderHighlightsVideo({ ...opts, inputPath: silent, outPath: mov });
  assert.ok(probeVideo(ffprobeBin, mov).hasAudio);
  assert.match(fs.readFileSync(path.join(dir, 'highlights.chapters.txt'), 'utf8'), /^00:00/);
  await assert.rejects(renderHighlightsVideo({ ...opts, outPath: mov, chaptersOutPath: mov }), /chapter path distinct/);
  await assert.rejects(renderHighlightsVideo({ ...opts, outPath: inputPath }), /output path distinct/);
  const target = path.join(dir, '123.highlights.mp4');
  fs.copyFileSync(mov, target);
  assert.equal(resolveTargetPaths(target, dir).videoPath, inputPath);
  project.settings.commentaryMode = 'duo';
  await assert.rejects(renderHighlightsVideo(opts), /API key/);
  fs.writeFileSync(path.join(dir,'123.plan.json'), JSON.stringify(game));
  const cli = spawnSync(process.execPath, ['src/highlights.mjs',inputPath,'--mode','none','--init','--no-replay','--graphics','--personality','beer'],
    { env: { ...process.env, FOUNDRY_DATA_DIR:dir }, encoding:'utf8', windowsHide:true });
  assert.equal(cli.status,0,cli.stderr);
  assert.doesNotMatch(cli.stdout,/Fetching standings/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir,'123.highlights.json')));
  assert.equal(saved.moments[0].replay, false);
  assert.equal(saved.settings.broadcastGraphics, true);
  assert.equal(saved.settings.personality, 'beer');
});
