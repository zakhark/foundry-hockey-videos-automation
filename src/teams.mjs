export const LEAGUE_TEAMS = [
  'Black Squadron',
  'Clockwork Orange',
  'Flamingos',
  'Green Goombas',
  'Kodiaks',
  'Kraken Cold Ones',
  'Mid Ice Crisis',
  'Reapers',
  'Sk8Balls',
  'UnDucks',
  'Whalers',
  'Yellow Jackets',
];

export const TEAM_ALIASES = {
  'sk8 balls': 'Sk8Balls',
  ducks: 'UnDucks',
};

const CANONICAL_BY_LOWER = new Map(LEAGUE_TEAMS.map((t) => [t.toLowerCase(), t]));

export function normalizeLeagueTeamName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const stripped = s.replace(/\s*\([A-Za-z0-9]{1,4}\)\s*$/, '').trim();
  const lower = stripped.toLowerCase();
  return TEAM_ALIASES[lower] || CANONICAL_BY_LOWER.get(lower) || stripped;
}
