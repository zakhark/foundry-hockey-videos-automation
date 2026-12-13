import assert from 'node:assert/strict';
import test from 'node:test';
import { listBlackBearGames } from '../src/blackbear-games.mjs';

test('BlackBear lists both rinks, normalizes Eastern dates and filters duplicate or unrelated events', async () => {
  const calls = [];
  const event = { id: '701', name: 'Whalers @ Ducks', event_utc_ts: Date.parse('2026-12-09T01:00Z') / 1000 };
  const games = await listBlackBearGames(async params => {
    calls.push([params.get('location'), params.get('offset')]);
    assert.deepEqual(params.getAll('stream_status[]'), ['finished', 'live']);
    assert.equal(params.get('categories[]'), '136');
    if (calls.length === 1) return { data: Array(100).fill(event), meta: { total: 101 } };
    return { data: [event, { ...event, name: 'Other @ Whalers', id: 703 }, { ...event, id: 702, event_utc_ts: event.event_utc_ts + 3600 }] };
  }, Date.parse('2026-12-10'));
  assert.deepEqual(calls, [['91','0'], ['91','100'], ['86','0']]);
  assert.deepEqual(games.map(g => g.blackbearId), [702, 701]);
  assert.equal(games[1].date, '2026-12-08');
  assert.equal(games[1].home, 'UnDucks');
  assert.equal(games[1].watchUrl, 'https://blackbearsports.tv/watch/701');
  assert.equal(games[1].num, undefined);
});

test('Direct sync stops at 180 days or three pages per rink', async () => {
  const now = Date.parse('2026-12-12');
  const event = { id: 1, name: 'Whalers @ Ducks', event_utc_ts: now / 1000 };
  const calls = [];
  const games = await listBlackBearGames(async params => {
    calls.push(params.get('location'));
    const old = { ...event, id: 2, event_utc_ts: event.event_utc_ts - 181 * 86400 };
    return { data: calls.length === 1 ? [old, event] : [event], meta: { total: 10000 } };
  }, now);
  assert.deepEqual(calls, ['91', '86', '86', '86']);
  assert.deepEqual(games.map(g => g.blackbearId), [1]);
});
