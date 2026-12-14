import { chromium } from 'playwright';
import { detectBrowserOption } from './browser.mjs';
import { LEAGUE_TEAMS, normalizeLeagueTeamName } from './teams.mjs';

// Same adult-league listing as foundry-league-jsa/scripts/blackbear.js.
// The league game number is deliberately left to games.json for analytics.
const pageSize = 100;
const maxPagesPerRink = 3;
const historyMs = 180 * 86400000;

// Only these locally written messages may be displayed. Browser errors can include API keys.
export class BlackBearSyncError extends Error {}

const rinks = [91, 86]; // Jersey Shore Arena, Howell Ice Arena
const dates = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

export async function listBlackBearGames(fetchPage, now = Date.now()) {
  const cutoff = now - historyMs;
  const games = new Map();
  for (const location of rinks) {
    for (let offset = 0; offset < maxPagesPerRink * pageSize; offset += pageSize) {
      const params = new URLSearchParams({
        limit: pageSize, offset, location, sort_direction: 'desc', recursively_categories: 1, 'categories[]': 136,
      });
      for (const status of ['finished', 'live']) params.append('stream_status[]', status);
      const { data, meta } = await fetchPage(params);
      if (!Array.isArray(data)) throw new BlackBearSyncError('BlackBear TV returned an unexpected listing. Paste a game link instead.');
      let reachedCutoff = false;
      for (const event of data) {
        const start = Number(event?.event_utc_ts) * 1000;
        if (!(start > 0) || !Number.isFinite(new Date(start).getTime())) continue;
        if (start < cutoff) {
          reachedCutoff = true;
          continue;
        }
        const parts = String(event?.name || '').split(' @ ').map(normalizeLeagueTeamName);
        if (parts.length !== 2 || !parts.every(t => LEAGUE_TEAMS.includes(t))) continue;
        const id = Number(event.id);
        if (!Number.isSafeInteger(id) || id < 1) continue;
        games.set(id, {
          away: parts[0], home: parts[1], date: dates.format(start), start,
          blackbearId: id, watchUrl: 'https://blackbearsports.tv/watch/' + id,
        });
      }
      if (reachedCutoff || !data.length || (meta?.total != null ? offset + data.length >= meta.total : data.length < pageSize)) break;
    }
  }
  return [...games.values()].sort((a, b) => b.start - a.start);
}

export async function syncBlackBear(signal) {
  const browser = detectBrowserOption();
  if (!browser.ok) throw new BlackBearSyncError('Install Edge or Chrome to sync BlackBear TV.');
  // Listings are public. Avoid locking the persistent sign-in profile used by downloads.
  const instance = await chromium.launch({ ...browser.launchOptions, headless: true, timeout: 15000 });
  const stop = () => instance.close().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    instance.close().catch(() => {});
  }, 45000);
  try {
    signal?.throwIfAborted();
    const context = await instance.newContext();
    const page = await context.newPage();
    const [response] = await Promise.all([
      page.waitForResponse(r => {
        const url = new URL(r.url());
        return url.protocol === 'https:' && url.pathname.endsWith('/api/get_api_key') &&
          r.request().method() === 'POST' && r.ok();
      }, { timeout: 15000 }),
      page.goto('https://blackbearsports.tv/', { waitUntil: 'domcontentloaded', timeout: 15000 }),
    ]);
    const api = new URL(response.url()).origin;
    const key = (await response.json()).data?.api_key;
    if (!key) throw new BlackBearSyncError('Could not start a BlackBear TV session. Try syncing again.');
    return await listBlackBearGames(async params => {
      params.set('api_key', key);
      const result = await context.request.get(api + '/api/events?' + params, { timeout: 10000, maxRedirects: 0 });
      if (!result.ok()) throw new BlackBearSyncError('BlackBear TV listing unavailable (HTTP ' + result.status() + '). Try again later.');
      return result.json();
    });
  } catch (err) {
    if (timedOut || err.name === 'TimeoutError') {
      throw new BlackBearSyncError('BlackBear TV took too long to respond. Retry sync or paste a game link.');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', stop);
    clearTimeout(deadline);
    await instance.close().catch(() => {});
  }
}
