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
  maxConnections: 600, socketsPerUser: 2,
  maxRooms: 60, roomsPerCompany: 20,
});
