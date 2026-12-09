// Per company + per person storage for Runly games (records, preferences, tutorial done). One JSON entry per game, company
// and user, so two people on one device, or one person in two companies, never see each other's records. The values are
// local and unsigned: fine for a personal best, never trustworthy for a competitive ranking (that needs a server that
// replays the run). Pure: storage is injected.
const PREFIX = "runly.games.v1";

export function gameKey(gameId, { companyId, userId } = {}) {
  if (!gameId) throw new TypeError("gameId required");
  return `${PREFIX}.${gameId}.${companyId || "no-company"}.${userId || "anonymous"}`;
}

const MAX_SCORE = 10_000_000;
const cleanScore = (n) => (Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_SCORE) : 0);

export function createGameStore(gameId, scope, storage = globalThis.localStorage) {
  const key = gameKey(gameId, scope);
  function read() {
    try {
      const v = JSON.parse(storage?.getItem(key) ?? "null");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
  function write(patch) {
    const next = { ...read(), ...patch };
    try { storage?.setItem(key, JSON.stringify(next)); } catch { /* storage unavailable: lasts this session only */ }
    return next;
  }
  return {
    key,
    read,
    best: () => cleanScore(read().best),
    // -> true when `score` is a new personal best (and stores it).
    saveBest(score) {
      const s = cleanScore(score);
      if (s <= cleanScore(read().best)) return false;
      write({ best: s, bestAt: new Date().toISOString() });
      return true;
    },
    // Shallow merge of top-level fields (e.g. a game's own stats).
    merge: (patch) => write(patch),
    prefs: () => { const p = read().prefs; return p && typeof p === "object" && !Array.isArray(p) ? p : {}; },
    savePrefs: (patch) => write({ prefs: { ...(read().prefs ?? {}), ...patch } }).prefs,
    flag: (name) => read().flags?.[name] === true,
    setFlag: (name, value = true) => write({ flags: { ...(read().flags ?? {}), [name]: Boolean(value) } }),
  };
}
