import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startStudioServer } from '../src/studio.mjs';

test('Drafts survive restart, reject stale writers and leave the plan intact until confirmation', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-draft-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir);
  const basePath = path.join(downloadsDir, '711');
  const plan = { duration: 600, segments: [{ start: 10, end: 580 }], goals: [] };
  fs.writeFileSync(basePath + '.mp4', 'mock');
  fs.writeFileSync(basePath + '.plan.json', JSON.stringify(plan));
  const open = () => startStudioServer({
    port: 0, rootDir, downloadsDir, openInBrowser: false,
    fetchImpl: async () => Response.json({ games: [] }),
  });
  let studio = await open();
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const read = async () => {
    const html = await (await fetch(studio.url + 'game/711/review-cuts')).text();
    return JSON.parse(html.match(/const STATE = (.*);/)[1]).review;
  };
  const post = (body, route = 'plan') => fetch(studio.url + 'api/games/711/' + route, {
    method: 'POST', headers: { 'X-Studio-Token': studio.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const { base } = await read();
  const edit = { action: 'draft', base, segments: plan.segments, goals: [{ rawTime: 200, reviewed: true }] };
  const { revision } = await (await post(edit)).json();
  assert.ok(revision);
  assert.equal((await post(edit)).status, 409);
  assert.equal((await post({ target: '711' }, '../download')).status, 409);
  assert.equal((await post({}, 'render')).status, 409);
  assert.equal((await post({}, 'analyze')).status, 409);
  await studio.close();
  studio = await open();
  assert.equal((await read()).draft.revision, revision);
  assert.equal((await post({ ...edit, revision, action: 'confirm', goals: [{ rawTime: 700 }] })).status, 400);
  assert.deepEqual(JSON.parse(fs.readFileSync(basePath + '.plan.json')), plan);
  assert.equal((await post({ ...edit, revision, discard: true })).status, 200);
  assert.equal((await read()).draft, null);
  await post(edit);
  fs.appendFileSync(basePath + '.mp4', 'changed');
  assert.equal((await read()).staleDraft, true);
  assert.equal((await (await fetch(studio.url + 'api/games/711')).json()).staleDraft, true);
  assert.equal((await read()).draft, null);
  assert.equal((await post(edit)).status, 409);
  assert.equal((await post({ ...edit, base: (await read()).base, action: 'confirm' })).status, 200);
  assert.equal(fs.existsSync(basePath + '.review-draft.json'), false);
});
