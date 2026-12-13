import test from 'node:test';
import assert from 'node:assert/strict';
import { JobManager } from '../src/studio-jobs.mjs';

test('A render log cannot complete the job before the process exits', { timeout: 8000 }, async t => {
  const jobs = new JobManager();
  t.after(() => jobs.disposeAll());
  for (const exit of [0, 1]) {
    const progress = [];
    let unsubscribe;
    const finished = new Promise(resolve => {
      unsubscribe = jobs.subscribe((event, data) => {
        if (event === 'job-progress') progress.push(data);
        if (event === 'job-finished') resolve(data);
      });
    });
    jobs.start({
      type: 'render', gameId: '701', scriptPath: '-e',
      args: ['console.log("Done! Edited video saved to: demo.mp4"); process.exitCode = ' + exit],
    });
    const result = await finished;
    unsubscribe();
    assert.equal(progress.at(-1).pct, 99);
    assert.equal(progress.at(-1).phase, 'Finishing up');
    assert.equal(result.status, exit ? 'failed' : 'succeeded');
    assert.equal(result.pct, exit ? 99 : 100);
  }
});
