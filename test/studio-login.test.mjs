import test from 'node:test';
import assert from 'node:assert/strict';
import { JobManager } from '../src/studio-jobs.mjs';

test('BlackBear save ends the input pipe and reserves 100% for process completion', { timeout: 8000 }, async t => {
  const jobs = new JobManager();
  t.after(() => jobs.disposeAll());
  // Reproduce a Windows login child that reports a saved session but waits for EOF.
  const script = `
    process.stdin.once('data', () => console.log('Session saved.'));
    process.stdin.once('end', () => console.log('Input closed.'));
    console.log('Press Enter here once you are logged in');
  `;
  const progress = [];
  const finished = new Promise(resolve => {
    jobs.subscribe((event, job) => {
      if (event === 'job-progress') progress.push(job.pct);
      if (event === 'job-finished') resolve(job);
    });
  });
  const job = jobs.start({ type: 'login', scriptPath: '-e', args: [script], allowStdin: true });
  assert.equal(jobs.sendInput(job.id), true);
  assert.equal(jobs.sendInput(job.id), false);
  const result = await finished;
  assert.ok(result.logs.includes('Input closed.'));
  assert.ok(progress.includes(95));
  assert.ok(!progress.includes(100));
  assert.equal(result.status, 'succeeded');
  assert.equal(result.pct, 100);
  assert.equal(jobs.active, null);
});
