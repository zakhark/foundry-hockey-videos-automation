import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function parseTimestamp(val, fallbackNum) {
  if (typeof val === 'string' && val.trim()) {
    const parts = val.trim().split(':').map(Number);
    if (parts.every((n) => Number.isFinite(n))) {
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
  }
  return typeof fallbackNum === 'number' ? fallbackNum : null;
}

function formatSec(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function compareGame(controlPath) {
  const control = JSON.parse(fs.readFileSync(controlPath, 'utf8'));
  const dir = path.dirname(controlPath);
  const stem = path.basename(controlPath, '.control.json');
  const planPath = path.join(dir, `${stem}.plan.json`);

  if (!fs.existsSync(planPath)) {
    return { gameId: stem, passed: false, lines: [`Missing ${planPath}`] };
  }

  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const tol = control.tolerances || {};
  const isFallback = Boolean(plan.usedFallback);
  const startEarlyTol = Math.max(isFallback ? 25 : 0, tol.periodStartEarlySec ?? tol.periodStartSec ?? 15);
  const startLateTol = Math.max(isFallback ? 5 : 0, tol.periodStartLateSec ?? tol.periodStartSec ?? 15);
  const endTol = Math.max(isFallback ? 10 : 0, tol.periodEndSec ?? 10);
  const goalTol = Math.max(isFallback ? 15 : 0, tol.goalRawSec ?? 15);

  const lines = [];
  let passed = true;

  const expectedPeriods = control.periods || [];
  const actualSegments = plan.segments || [];
  if (actualSegments.length !== expectedPeriods.length) {
    passed = false;
    lines.push(`  Periods count mismatch: got ${actualSegments.length}, expected ${expectedPeriods.length}`);
  } else {
    for (let i = 0; i < expectedPeriods.length; i++) {
      const expStart = parseTimestamp(expectedPeriods[i].startTimestamp, expectedPeriods[i].start);
      const expEnd = parseTimestamp(expectedPeriods[i].endTimestamp, expectedPeriods[i].end);
      const act = actualSegments[i];
      const dStart = Math.round(act.start - expStart);
      const dEnd = Math.round(act.end - expEnd);
      const startOk = dStart >= -startEarlyTol && dStart <= startLateTol;
      const ok = startOk && Math.abs(dEnd) <= endTol;
      if (!ok) passed = false;
      lines.push(
        `  P${i + 1}: ${ok ? 'PASS' : 'FAIL'} | start ${formatSec(act.start)} (exp ${formatSec(expStart)}, ${dStart >= 0 ? `+${dStart}` : dStart}s) | end ${formatSec(act.end)} (exp ${formatSec(expEnd)}, ${dEnd >= 0 ? `+${dEnd}` : dEnd}s)`
      );
    }
  }

  const expectedGoals = control.goals || [];
  const actualGoals = plan.goals || [];
  if (actualGoals.length !== expectedGoals.length) {
    passed = false;
    lines.push(`  Goals count mismatch: got ${actualGoals.length}, expected ${expectedGoals.length}`);
  } else {
    for (let i = 0; i < expectedGoals.length; i++) {
      const expRaw = parseTimestamp(expectedGoals[i].rawTimestamp, expectedGoals[i].rawTime);
      const act = actualGoals[i];
      const dGoal = Math.round(act.rawTime - expRaw);
      const ok = Math.abs(dGoal) <= goalTol;
      if (!ok) passed = false;
      lines.push(
        `  G${i + 1} (${expectedGoals[i].score}): ${ok ? 'PASS' : 'FAIL'} | ${formatSec(act.rawTime)} (exp ${formatSec(expRaw)}, ${dGoal >= 0 ? `+${dGoal}` : dGoal}s) [${act.detectionMethod || 'unknown'}]`
      );
    }
  }

  return { gameId: stem, passed, lines };
}

function main() {
  const args = process.argv.slice(2);
  const compareOnly = args.includes('--compare-only');
  const forceFallback = args.includes('--force-fallback');
  const filterIds = args.filter((a) => !a.startsWith('--'));

  const benchDir = path.resolve('benchmark');
  if (!fs.existsSync(benchDir)) {
    console.error(`Benchmark directory not found: ${benchDir}`);
    process.exit(1);
  }

  const controls = fs
    .readdirSync(benchDir)
    .filter((f) => f.endsWith('.control.json'))
    .filter((f) => filterIds.length === 0 || filterIds.includes(path.basename(f, '.control.json')))
    .sort();

  if (controls.length === 0) {
    console.error('No matching *.control.json files found in benchmark/');
    process.exit(1);
  }

  let allPassed = true;
  for (const file of controls) {
    const stem = path.basename(file, '.control.json');
    const mp4Path = path.join(benchDir, `${stem}.mp4`);
    const controlPath = path.join(benchDir, file);

    console.log(`\n=== Benchmark: ${stem} ===`);
    if (!compareOnly) {
      if (!fs.existsSync(mp4Path)) {
        console.error(`  Missing video: ${mp4Path}`);
        allPassed = false;
        continue;
      }
      const procArgs = ['src/process.mjs', mp4Path, '--analyze-only', ...(forceFallback ? ['--force-fallback'] : [])];
      const res = spawnSync(process.execPath, procArgs, {
        stdio: 'inherit',
      });
      if (res.status !== 0) {
        console.error(`  process.mjs failed with exit code ${res.status}`);
        allPassed = false;
        continue;
      }
    }

    const result = compareGame(controlPath);
    if (!result.passed) allPassed = false;
    for (const line of result.lines) console.log(line);
    console.log(`Result (${stem}): ${result.passed ? 'PASS' : 'FAIL'}`);
  }

  process.exit(allPassed ? 0 : 1);
}

main();
