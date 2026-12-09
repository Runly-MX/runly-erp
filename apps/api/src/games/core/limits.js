// Token bucket: `rate` tokens per second, up to `burst`. take(n) -> false when the caller is over its budget.
export function createBucket(rate, burst, now = () => performance.now()) {
  let tokens = burst, last = now();
  return {
    take(n = 1) {
      const t = now();
      tokens = Math.min(burst, tokens + ((t - last) / 1000) * rate);
      last = t;
      if (tokens < n) return false;
      tokens -= n;
      return true;
    },
  };
}

export const GAMES_LIMITS = Object.freeze({
  maxPayload: 1024, // bytes per client frame
  msgRate: 40, msgBurst: 60, // client messages per second
  byteRate: 4096, byteBurst: 8192, // client bytes per second
  strikes: 10, // malformed or over-budget messages before the socket is closed
  authTimeoutMs: 5000,
  pingMs: 10_000, deadMs: 25_000,
  softBuffer: 64 * 1024, hardBuffer: 1024 * 1024, // outgoing backlog: skip deltas / close
  // Pilot defaults (F05 spec §7): conservative for a small VPS; the F04 lab ran 50 rooms on a dev machine, not a promise.
  maxConnections: 200, socketsPerUser: 2,
  maxRooms: 20, roomsPerCompany: 5,
  loopBusyRatio: 0.75, // event-loop utilization over 10 s above this: refuse new rooms and starts (ERP first)
});

const positive = (v, d, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : d; };

export function gamesLimitsFromEnv(env = process.env, base = GAMES_LIMITS) {
  return Object.freeze({
    ...base,
    maxRooms: positive(env.RUNLY_GAMES_MAX_ROOMS, base.maxRooms, 200),
    roomsPerCompany: positive(env.RUNLY_GAMES_ROOMS_PER_COMPANY, base.roomsPerCompany, 100),
    maxConnections: positive(env.RUNLY_GAMES_MAX_SOCKETS, base.maxConnections, 2000),
  });
}
