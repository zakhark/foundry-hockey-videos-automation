import { chromium } from 'playwright';
import { detectBrowserOption } from './browser.mjs';
import { LEAGUE_TEAMS, normalizeLeagueTeamName } from './teams.mjs';

// Same adult-league listing as foundry-league-jsa/scripts/blackbear.js.
// The league game number is deliberately left to games.json for analytics.
const api = 'https://blackbear-ep-drbwhnh8gtdafucc.a03.azurefd.net';
const rinks = [91, 86]; // Jersey Shore Arena, Howell Ice Arena
const dates = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

export async function listBlackBearGames(fetchPage) {
  const games = new Map();
  for (const location of rinks) {
    for (let offset = 0; offset < 5000; offset += 100) {
      const params = new URLSearchParams({
        limit: 100, offset, location, sort_direction: 'desc', recursively_categories: 1, 'categories[]': 136,
      });
      for (const status of ['finished', 'live']) params.append('stream_status[]', status);
      const { data, meta } = await fetchPage(params);
      if (!Array.isArray(data)) throw new Error('Unexpected BlackBear response.');
      for (const event of data) {
        const parts = String(event?.name || '').split(' @ ').map(normalizeLeagueTeamName);
        if (parts.length !== 2 || !parts.every(t => LEAGUE_TEAMS.includes(t))) continue;
        const id = Number(event.id);
        const start = Number(event.event_utc_ts) * 1000;
        if (!Number.isSafeInteger(id) || id < 1 || !(start > 0) || !Number.isFinite(new Date(start).getTime())) continue;
        games.set(id, {
          away: parts[0], home: parts[1], date: dates.format(start), start,
          blackbearId: id, watchUrl: 'https://blackbearsports.tv/watch/' + id,
        });
      }
      if (!data.length || (meta?.total != null ? offset + data.length >= meta.total : data.length < 100)) break;
    }
  }
  return [...games.values()].sort((a,b) => b.start - a.start);
}

export async function syncBlackBear() {
  const browser = detectBrowserOption();
  if (!browser.ok) throw new Error('Install Edge or Chrome to sync BlackBear TV.');
  // Listings are public. Avoid locking the persistent sign-in profile used by downloads.
  const instance = await chromium.launch({ ...browser.launchOptions, headless: true, timeout: 15000 });
  const deadline = setTimeout(() => instance.close().catch(() => {}), 45000);
  try {
    const context = await instance.newContext();
    const page = await context.newPage();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().split('?')[0] === api + '/api/get_api_key' && r.request().method() === 'POST', { timeout: 15000 }),
      page.goto('https://blackbearsports.tv/', { waitUntil: 'domcontentloaded', timeout: 15000 }),
    ]);
    const key = (await response.json()).data?.api_key;
    if (!key) throw new Error('BlackBear session unavailable.');
    return await listBlackBearGames(async params => {
      params.set('api_key', key);
      const result = await context.request.get(api + '/api/events?' + params, { timeout: 10000, maxRedirects: 0 });
      if (!result.ok()) throw new Error('BlackBear listing unavailable (' + result.status() + ').');
      return result.json();
    });
  } finally {
    clearTimeout(deadline);
    await instance.close();
  }
}
