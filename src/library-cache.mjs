import fs from 'node:fs';
import path from 'node:path';

const day = 86400000;

// Store listing metadata only. Credentials, full box scores and playback URLs stay out of the cache.
export function openLibraryCache(rootDir, siteUrl, now = Date.now) {
  const file = path.join(rootDir, '.studio-library.json');
  let previous;
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const cache = previous?.version === 1 && previous.siteUrl === siteUrl
    ? previous : { version: 1, siteUrl };
  const valid = game => game && Number.isSafeInteger(Number(game.blackbearId)) &&
    Number(game.blackbearId) > 0 && typeof game.home === 'string' && typeof game.away === 'string';
  for (const source of ['league', 'blackbear']) {
    const entry = cache[source];
    if (!Array.isArray(entry?.games) || !Number.isFinite(entry.at)) delete cache[source];
    else entry.games = entry.games.filter(g => valid(g) && (source !== 'blackbear' || g.start >= now() - 180 * day));
  }
  function update(source, games, season) {
    const at = now();
    const known = new Map();
    for (const item of [cache.league, cache.blackbear]) {
      for (const g of item?.games || []) known.set(Number(g.blackbearId), g.discovered);
    }
    const baseline = Boolean(cache[source]);
    cache[source] = {
      at, season,
      games: games.filter(valid).map(({ blackbearId, home, away, date, num, ttsGameId, start }) => ({
        blackbearId: Number(blackbearId), home, away, date, num, ttsGameId, start,
        discovered: known.get(Number(blackbearId)) ?? (baseline ? at : 0),
      })),
    };
    try {
      fs.writeFileSync(file + '.tmp', JSON.stringify(cache));
      fs.renameSync(file + '.tmp', file);
      warning = '';
    } catch { warning = 'Could not save the game list for offline use.'; }
  }
  let warning = '';
  return {
    update,
    get league() { return cache.league; },
    get blackbear() { return cache.blackbear; },
    get warning() { return warning; },
    newIds() {
      const ids = new Set();
      for (const item of [cache.league, cache.blackbear]) {
        for (const game of item?.games || []) {
          if (game.discovered && now() - game.discovered < 7 * day) ids.add(game.blackbearId);
        }
      }
      return ids;
    },
  };
}
