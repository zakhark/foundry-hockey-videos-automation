import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { JobManager, parseProgressFromLine } from '../src/studio-jobs.mjs';
import { isBlackBearAuthSuccessResponse, waitForLogin } from '../src/download.mjs';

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

test('isBlackBearAuthSuccessResponse classifies login, auth-check, and unrelated URLs', () => {
  const base = 'https://blackbear-ep.example.net/api';
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/v2/auth/login`, 'POST', 200), 'login');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/v2/auth/social/google`, 'POST', 201), 'login');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/auth/add_session`, 'POST', 200), 'login');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/v2/auth/login`, 'POST', 422), null);
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/auth-check`, 'GET', 401), 'auth-check-unauth');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/auth-check`, 'GET', 200), 'auth-check-ok');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/profile`, 'GET', 200), 'auth-check-ok');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/user/access`, 'GET', 200), 'auth-check-ok');
  assert.equal(isBlackBearAuthSuccessResponse(`${base}/events`, 'GET', 200), null);
  assert.equal(isBlackBearAuthSuccessResponse('http://evil.example/api/v2/auth/login', 'POST', 200), null);
});

function createMockLoginEnv() {
  const context = new EventEmitter();
  const page = new EventEmitter();
  context.pages = () => [page];
  const input = new PassThrough();
  const output = new PassThrough();
  const logs = [];
  const emitResponse = (url, method, status) => {
    page.emit('response', {
      url: () => url,
      status: () => status,
      request: () => ({ method: () => method }),
    });
  };
  return { context, page, input, output, logs, emitResponse };
}

test('waitForLogin resolves automatically on login POST and SSO auth-check transition', { timeout: 5000 }, async () => {
  for (const mode of ['post', 'sso']) {
    const { context, page, input, output, logs, emitResponse } = createMockLoginEnv();
    const done = waitForLogin(context, {
      page,
      settleMs: 25,
      input,
      output,
      log: (msg) => logs.push(msg),
    });
    emitResponse('https://api.blackbear.example/api/auth-check', 'GET', 401);
    if (mode === 'post') {
      emitResponse('https://api.blackbear.example/api/v2/auth/login', 'POST', 200);
    } else {
      emitResponse('https://api.blackbear.example/api/auth-check', 'GET', 200);
    }
    const result = await done;
    assert.equal(result.reason, 'auto');
    assert.ok(logs.some((l) => /Sign-in detected/i.test(l)));
    assert.equal(page.listenerCount('response'), 0);
    assert.equal(context.listenerCount('close'), 0);
  }
});

test('waitForLogin does not auto-close an already-authenticated session until sign-out or close', { timeout: 5000 }, async () => {
  const { context, page, input, output, logs, emitResponse } = createMockLoginEnv();
  let resolved = false;
  const done = waitForLogin(context, {
    page,
    settleMs: 25,
    input,
    output,
    log: (msg) => logs.push(msg),
  }).then((res) => {
    resolved = true;
    return res;
  });

  emitResponse('https://api.blackbear.example/api/auth-check', 'GET', 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(resolved, false);
  assert.ok(logs.some((l) => /Existing BlackBear TV session detected/i.test(l)));

  // Switching accounts: sign out (401) then sign back in (200) triggers auto-save.
  emitResponse('https://api.blackbear.example/api/auth-check', 'GET', 401);
  emitResponse('https://api.blackbear.example/api/auth-check', 'GET', 200);
  const result = await done;
  assert.equal(result.reason, 'auto');
});

test('waitForLogin supports manual Enter fallback', { timeout: 5000 }, async () => {
  const { context, page, input, output } = createMockLoginEnv();
  const done = waitForLogin(context, { page, settleMs: 25, input, output, log: () => {} });
  input.write('\n');
  const result = await done;
  assert.equal(result.reason, 'stdin');
});

test('parseProgressFromLine maps login detection phases accurately', () => {
  assert.deepEqual(
    parseProgressFromLine('login', 'Sign in to blackbearsports.tv in the browser window'),
    { pct: 50, phase: 'Waiting for sign-in', detail: 'Sign in to blackbearsports.tv in the browser window' }
  );
  assert.deepEqual(
    parseProgressFromLine('login', 'Existing BlackBear TV session detected.'),
    { pct: 75, phase: 'Already signed in', detail: 'Existing BlackBear TV session detected.' }
  );
  assert.deepEqual(
    parseProgressFromLine('login', 'Sign-in detected! Saving session...'),
    { pct: 95, phase: 'Finishing sign-in', detail: 'Sign-in detected! Saving session...' }
  );
});
