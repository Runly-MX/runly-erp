// Games WebSocket transport (F04 spec §3, §9). Attached to the API's HTTP server through the `upgrade` event, path
// /games/ws. Generic: it checks origin, TLS, size, rate and the ticket handshake, then hands an authenticated connection
// to onJoin(). It knows nothing about a game's rules; `parse` is the game's message validator.
import { WebSocketServer } from "ws";
import { createBucket, GAMES_LIMITS } from "./limits.js";

const CLOSE = { unauthorized: 4401, authTimeout: 4408, abuse: 4008, slow: 4009, serverFull: 4429, tooMany: 4429 };

export function createGamesTransport({ path = "/games/ws", tickets, allowedOrigins = [], requireTls = false, parse, onJoin, limits = GAMES_LIMITS, log = () => {} }) {
  const origins = new Set(allowedOrigins.map((o) => o.replace(/\/+$/, "").toLowerCase()).filter(Boolean));
  const wss = new WebSocketServer({
    noServer: true, maxPayload: limits.maxPayload, clientTracking: false,
    // Deltas compress ~3x (lab: 8 players 12.4 -> 4.6 KB/s); small window and memLevel keep ~10 KB per socket.
    perMessageDeflate: { threshold: 96, serverMaxWindowBits: 11, zlibDeflateOptions: { level: 6, memLevel: 4 }, concurrencyLimit: 4 },
  });
  const conns = new Set();
  const perUser = new Map();
  const counters = { upgrades: 0, rejected: 0, authFailed: 0, abuse: 0, slow: 0, dead: 0 };
  let nextId = 1;

  function reject(socket, status, text) {
    counters.rejected++;
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  // -> true when the request was for this path (handled or rejected), false to let others handle it.
  function handleUpgrade(req, socket, head) {
    let url;
    try { url = new URL(req.url, "http://x"); } catch { return false; }
    if (url.pathname !== path) return false;
    counters.upgrades++;
    const origin = String(req.headers.origin ?? "").replace(/\/+$/, "").toLowerCase();
    if (!origin || !origins.has(origin)) { reject(socket, 403, "Forbidden"); return true; }
    const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
    if (requireTls && !req.socket.encrypted && proto !== "https") { reject(socket, 426, "Upgrade Required"); return true; }
    if (conns.size >= limits.maxConnections) { reject(socket, 503, "Service Unavailable"); return true; }
    wss.handleUpgrade(req, socket, head, accept);
    return true;
  }

  function accept(ws) {
    const msgBucket = createBucket(limits.msgRate, limits.msgBurst);
    const byteBucket = createBucket(limits.byteRate, limits.byteBurst);
    const conn = {
      id: nextId++, identity: null, lastPong: Date.now(), strikes: 0, bytesOut: 0, bytesIn: 0, msgsOut: 0, needsKey: true,
      onMessage: null, onClose: null,
      get buffered() { return ws.bufferedAmount; },
      send(text) {
        if (ws.readyState !== 1) return false;
        if (ws.bufferedAmount > limits.hardBuffer) { counters.slow++; conn.close(CLOSE.slow, "slow"); return false; }
        if (ws.bufferedAmount > limits.softBuffer) return false;
        ws.send(text); conn.bytesOut += text.length; conn.msgsOut++;
        return true;
      },
      close(code, reason = "") { if (ws.readyState <= 1) ws.close(code, reason); },
    };
    conns.add(conn);
    const authTimer = setTimeout(() => { if (!conn.identity) conn.close(CLOSE.authTimeout, "auth"); }, limits.authTimeoutMs);
    const strike = () => { if (++conn.strikes >= limits.strikes) { counters.abuse++; conn.close(CLOSE.abuse, "abuse"); } };

    ws.on("message", (data, isBinary) => {
      conn.bytesIn += data.length;
      if (isBinary || !msgBucket.take() || !byteBucket.take(data.length)) return strike();
      const msg = parse(data.toString("utf8"));
      if (!msg) return strike();
      if (conn.identity) return conn.onMessage?.(msg);
      if (msg.t !== "auth") return strike();
      const identity = tickets.consume(msg.ticket);
      if (!identity) { counters.authFailed++; return conn.close(CLOSE.unauthorized, "ticket"); }
      const n = perUser.get(identity.userId) ?? 0;
      if (n >= limits.socketsPerUser) return conn.close(CLOSE.tooMany, "sockets");
      perUser.set(identity.userId, n + 1);
      conn.identity = identity;
      clearTimeout(authTimer);
      const failed = onJoin(conn);
      if (failed) conn.close(failed.code, failed.reason ?? "");
    });
    ws.on("pong", () => { conn.lastPong = Date.now(); });
    ws.on("error", () => {});
    ws.on("close", (code) => {
      clearTimeout(authTimer);
      conns.delete(conn);
      if (conn.identity) {
        const n = (perUser.get(conn.identity.userId) ?? 1) - 1;
        if (n > 0) perUser.set(conn.identity.userId, n); else perUser.delete(conn.identity.userId);
      }
      conn.onClose?.(code);
    });
    conn.ws = ws;
  }

  const heartbeat = setInterval(() => {
    const t = Date.now();
    for (const c of conns) {
      if (t - c.lastPong > limits.deadMs) { counters.dead++; c.ws.terminate(); continue; }
      if (c.ws.readyState === 1) c.ws.ping();
    }
    tickets.sweep();
  }, limits.pingMs);
  heartbeat.unref?.();

  function close() {
    clearInterval(heartbeat);
    for (const c of conns) c.close(1001, "shutdown");
    wss.close();
  }

  return { handleUpgrade, close, counters, get connections() { return conns.size; } };
}
