// Runly Games realtime server (F04). Everything games-specific the API process runs lives under apps/api/src/games, behind
// this one factory, so it can move to its own process later: give it the HTTP server, a result writer and a membership
// checker. Disabled entirely with RUNLY_GAMES_REALTIME=off (rollback switch).
import { performance } from "node:perf_hooks";
import { createTicketIssuer } from "./core/tickets.js";
import { createRoomRegistry } from "./core/rooms.js";
import { createGamesTransport } from "./core/transport.js";
import { GAMES_LIMITS } from "./core/limits.js";
import { createBumpRoom } from "./bump/room.js";
import { parseClientMessage } from "../../../shared/games/bump/net/protocol.js";

export const GAMES_WS_PATH = "/games/ws";
export const gamesRealtimeEnabled = (env = process.env) => String(env.RUNLY_GAMES_REALTIME ?? "on").toLowerCase() !== "off";

export function gamesAllowedOrigins(env = process.env) {
  return [env.RUNLY_APP_URL, env.PUBLIC_APP_URL, ...(env.GAMES_WS_ALLOWED_ORIGINS ?? "").split(",")].map((s) => String(s ?? "").trim()).filter(Boolean);
}

// Event-loop utilization over a rolling window: the ERP shares this process, so games step back first when it is
// loaded. Utilization, not delay: delay histograms read ~30 ms at idle on Windows (timer granularity).
function createLoadGuard(limitRatio, windowMs = 10_000) {
  let prev = performance.eventLoopUtilization(), ratio = 0;
  const timer = setInterval(() => { const now = performance.eventLoopUtilization(); ratio = performance.eventLoopUtilization(now, prev).utilization; prev = now; }, windowMs);
  timer.unref?.();
  return { get ratio() { return ratio; }, get busy() { return ratio > limitRatio; }, stop() { clearInterval(timer); } };
}

export function createGamesServer({ saveResult, checkMembers = null, allowedOrigins = gamesAllowedOrigins(), requireTls = process.env.NODE_ENV === "production", limits = GAMES_LIMITS, roomTimes, matchOptions, log = () => {}, loadGuard = createLoadGuard(limits.loopBusyRatio ?? 0.75) } = {}) {
  const tickets = createTicketIssuer();
  const rooms = createRoomRegistry({ limits, checkMembers });
  let draining = false;
  // -> null, or why new rooms and match starts are refused right now (matches in progress always continue).
  const blocked = () => (draining ? "draining" : loadGuard.busy ? "busy" : null);
  const transport = createGamesTransport({
    path: GAMES_WS_PATH, tickets, allowedOrigins, requireTls, parse: parseClientMessage, limits, log,
    onJoin(conn) {
      const room = rooms.get(conn.identity.room);
      if (!room) return { code: 4404, reason: "gone" };
      if (room.companyId !== conn.identity.companyId) return { code: 4403, reason: "company" };
      return room.handler.join(conn);
    },
  });

  function createRoom({ companyId, userId }) {
    const why = blocked();
    if (why) return { error: why };
    const out = rooms.create({
      companyId, ownerId: userId, game: "bump",
      factory: (code, destroy) => createBumpRoom({ code, companyId, ownerId: userId, saveResult, onDestroy: destroy, log, matchOptions, blocked, ...(roomTimes ? { times: roomTimes } : {}) }),
    });
    return out.error ? { error: out.error } : { code: out.room.code, existing: !!out.existing };
  }

  // -> { ticket } or { error: "not_found" | "in_progress" | "full" }. A room of another company is "not_found".
  function issueTicket({ code, userId, companyId, name }) {
    const room = rooms.get(code);
    if (!room || room.companyId !== companyId) return { error: "not_found" };
    const allowed = room.handler.canJoin(userId);
    if (!allowed.ok) return { error: allowed.reason === "gone" ? "not_found" : allowed.reason };
    return { ticket: tickets.issue({ userId, companyId, room: room.code, name }) };
  }

  function attach(server) {
    server.on("upgrade", (req, socket, head) => {
      if (!transport.handleUpgrade(req, socket, head)) socket.destroy();
    });
  }

  function stats() {
    const list = rooms.list();
    return {
      rooms: list.length, playing: list.filter((r) => r.handler.phase === "playing").length, connections: transport.connections,
      tickets: tickets.usedCount, transport: { ...transport.counters },
      draining, busy: loadGuard.busy, loopUtilization: Math.round(loadGuard.ratio * 100) / 100,
      limits: { maxRooms: limits.maxRooms, roomsPerCompany: limits.roomsPerCompany, maxConnections: limits.maxConnections },
    };
  }

  // Pending invitations for one person in one company. -> [{ code, ...invite }]
  function invitationsFor({ companyId, userId, now = Date.now() }) {
    const out = [];
    for (const r of rooms.list()) {
      if (r.companyId !== companyId) continue;
      const inv = r.handler.inviteFor(userId, now);
      if (inv) out.push({ code: r.code, ...inv });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  function setDraining(on) {
    draining = !!on;
    for (const r of rooms.list()) r.handler.refresh();
    log("maintenance", { draining });
  }

  function close() { rooms.closeAll(4410, "shutdown"); transport.close(); loadGuard.stop?.(); }

  return {
    createRoom, issueTicket, attach, stats, close, rooms, invitationsFor, setDraining, blocked,
    get draining() { return draining; },
    closeCompany: (companyId) => rooms.closeCompany(companyId, 4423, "disabled"),
  };
}
