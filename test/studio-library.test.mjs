import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openLibraryCache } from '../src/library-cache.mjs';
import { startStudioServer } from '../src/studio.mjs';

import { libraryFilter } from '../src/studio-ui.mjs';

const example = { blackbearId: 701, away: 'Reapers', home: 'Whalers', date: '2026-12-08' };

test('Date searches match exact month, day and year independently of the game ID', () => {
  const game = { ...example, blackbearId: 1207 };
  for (const q of ['Dec 8', 'December 08, 2026', '2026-12-08', '12/8/2026', 'Reapers December', '1207']) {
    assert.ok(libraryFilter(q)(game), q);
  }
  for (const q of ['December 07', '12/7/2026', '2026-08-12', 'December 8 2025', 'Dec 2']) {
    assert.equal(libraryFilter(q)(game), false, q);
  }
});

test('League-only cache supplies saved game details when offline', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'league-only-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir);
  fs.writeFileSync(path.join(downloadsDir, '701.mp4'), 'fixture');
  const siteUrl = 'https://example.org/';
  openLibraryCache(rootDir, siteUrl).update('league', [{ ...example, num: 7 }], 4);
  const studio = await startStudioServer({
    rootDir, downloadsDir, siteUrl, port: 0, openInBrowser: false,
    fetchImpl: async () => { throw new Error('offline'); },
  });
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const { games } = await (await fetch(studio.url + 'api/state')).json();
  const { summary } = await (await fetch(studio.url + 'api/games/701')).json();
  for (const game of [games[0], summary]) {
    assert.equal(game.leagueGameNum, 7);
    assert.equal(game.season, 4);
    assert.equal(game.date, example.date);
    assert.match(game.teams, /Reapers.*Whalers/);
  }
});

test('Library tracks first discovery across sources, limits stored fields and expires badges', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-list-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let now = Date.now();
  const load = () => openLibraryCache(root, 'https://example.org/', () => now);
  const cache = load();
  cache.update('league', [{ ...example, token: 'secret' }], 1);
  cache.update('blackbear', [{ ...example, start: now }]);
  assert.equal(cache.newIds().size, 0);
  const next = { ...example, blackbearId: 702, start: now };
  cache.update('blackbear', [next]);
  cache.update('league', [example, next], 1);
  assert.deepEqual([...load().newIds()], [702]);
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.studio-library.json'), 'utf8'), /secret/);
  assert.equal(openLibraryCache(root, 'https://other.example.org/').league, undefined);
  now += 8 * 86400000;
  assert.equal(load().newIds().size, 0);
  now += 180 * 86400000;
  assert.equal(load().blackbear.games.length, 0);
});

test('Offline restart retains listings, prioritizes league IDs and rate limits automatic sync', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-offline-'));
  let offline = false;
  let syncs = 0;
  const open = () => startStudioServer({
    rootDir, downloadsDir: path.join(rootDir, 'downloads'), port: 0, openInBrowser: false,
    fetchImpl: async () => {
      if (offline) throw new Error('offline');
      return Response.json({ schema: 'games-v1', season: 4, games: [{ ...example, num: 7 }] });
    },
    syncBlackBearImpl: async () => {
      syncs++;
      if (offline) throw new Error('offline');
      return [example, { ...example, blackbearId: 702 }].map(g => ({ ...g, start: Date.now() }));
    },
  });
  let studio = await open();
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const sync = automatic => fetch(studio.url + 'api/sync-blackbear', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({ automatic }),
  });
  assert.equal((await sync(true)).status, 200);
  await studio.close();
  offline = true;
  studio = await open();
  assert.equal((await (await sync(true)).json()).skipped, true);
  assert.equal(syncs, 1);
  assert.equal((await sync(false)).status, 502);
  const state = await (await fetch(studio.url + 'api/state')).json();
  assert.ok(state.siteGamesError);
  assert.equal(state.availableFromSite.length, 2);
  assert.equal(state.availableFromSite.find(g => g.blackbearId === 701).num, 7);
});
