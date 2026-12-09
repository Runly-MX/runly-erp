// Runly Games statistics from server results only (F05 spec §5). game_match_result is the single store; nothing here
// reads a client-reported score. Cancelled matches (shutdown, abandon) are never stored, so they never count.
export const LEADERBOARD_PERIODS = ["week", "month", "all"];
export const optInKey = (companyId) => `games.leaderboard:${companyId}`;

// Start of the period, on UTC calendar boundaries. shortcut: UTC weeks/months, use the company time zone when one exists.
export function periodStart(period, now = new Date()) {
  if (period === "week") {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // Monday
    return d;
  }
  if (period === "month") return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return new Date(0);
}

// One row per (match, person) of a company and game since a date, with the facts that rank. Bots are excluded.
function personRows(prisma, { companyId, game, since, userId = null }) {
  return prisma.$queryRaw`
    SELECT p.value->>'userId' AS "userId",
           (r.winner_user_id IS NOT NULL AND r.winner_user_id::text = p.value->>'userId') AS won,
           COALESCE((p.value->>'forfeit')::boolean, false) AS forfeit,
           COALESCE((SELECT (s->>'wins')::int FROM jsonb_array_elements(r.standings) s WHERE (s->>'slot')::int = (p.value->>'slot')::int), 0) AS "roundsWon",
           (SELECT count(*) FROM jsonb_array_elements(r.participants) q WHERE q.value->>'userId' IS NOT NULL)::int AS humans
    FROM game_match_result r CROSS JOIN LATERAL jsonb_array_elements(r.participants) p
    WHERE r.company_id = ${companyId}::uuid AND r.game = ${game} AND r.ended_at >= ${since}
      AND p.value->>'userId' IS NOT NULL
      AND (${userId}::text IS NULL OR p.value->>'userId' = ${userId}::text)`;
}

const empty = () => ({ played: 0, won: 0, roundsWon: 0, forfeits: 0 });
function add(acc, row) { acc.played++; if (row.won) acc.won++; acc.roundsWon += Number(row.roundsWon) || 0; if (row.forfeit) acc.forfeits++; return acc; }

// The caller's own numbers: with other people (ranked kind) and alone with server bots (never ranked).
export async function personalStats(prisma, { companyId, userId, game = "bump" }) {
  const rows = await personRows(prisma, { companyId, game, since: new Date(0), userId });
  const out = { multiplayer: empty(), withBots: empty() };
  for (const r of rows) add(r.humans >= 2 ? out.multiplayer : out.withBots, r);
  return out;
}

// Ranking: matches with at least 2 people, only people who opted in and are still active members.
// -> [{ userId, name, played, won, roundsWon, rank }]
export async function leaderboard(prisma, { companyId, period, game = "bump", limit = 20, now = new Date() }) {
  const rows = await personRows(prisma, { companyId, game, since: periodStart(period, now) });
  const by = new Map();
  for (const r of rows) if (r.humans >= 2) add(by.get(r.userId) ?? by.set(r.userId, empty()).get(r.userId), r);
  if (!by.size) return [];
  const ids = [...by.keys()];
  const [prefs, members] = await Promise.all([
    prisma.userPreference.findMany({ where: { key: optInKey(companyId), userId: { in: ids } }, select: { userId: true, value: true } }),
    prisma.membership.findMany({ where: { companyId, userId: { in: ids }, enabled: true, user: { enabled: true, isBot: false } }, select: { userId: true, user: { select: { displayName: true } } } }),
  ]);
  const optedIn = new Set(prefs.filter((p) => p.value === true).map((p) => p.userId));
  const list = members.filter((m) => optedIn.has(m.userId)).map((m) => ({ userId: m.userId, name: m.user?.displayName || "Jugador", ...by.get(m.userId) }));
  list.sort((a, b) => b.won - a.won || b.roundsWon - a.roundsWon || b.played - a.played || a.name.localeCompare(b.name));
  list.forEach((x, i) => { const p = list[i - 1]; x.rank = p && p.won === x.won && p.roundsWon === x.roundsWon && p.played === x.played ? p.rank : i + 1; });
  return list.slice(0, limit);
}
