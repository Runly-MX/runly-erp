// Bump room: lobby, match orchestration and the connection rules of F04 spec §6-§7. One handler per room in the generic
// registry. Members are users of the room's company (enforced at ticket issue); slots exist only during a match.
import { randomInt } from "node:crypto";
import { createBumpSession } from "./session.js";
import { MAX_PARTICIPANTS, PROTOCOL } from "../../../../shared/games/bump/net/protocol.js";

export const ROOM_TIMES = Object.freeze({
  graceMs: 20_000, // match: inert body, then forfeit (approved 2026-12-09)
  lobbyDropMs: 60_000, // lobby/ended: a disconnected member is removed after this
  lobbyIdleMs: 10 * 60_000,
  endedKeepMs: 5 * 60_000,
  matchCapMs: 20 * 60_000, // safety net over the mode's own bound (maxRounds x 120 s)
  inviteMs: 15 * 60_000, // an invitation lives this long, or as long as the room
  reinviteMs: 60_000, // the same person is not invited again to the same room sooner
});
const BOT_NAMES = { splash: "Splash", berry: "Berry", mint: "Mint", grape: "Grape", sunny: "Sunny" };
const BOT_ORDER = Object.keys(BOT_NAMES);

export function createBumpRoom({ code, companyId, ownerId, saveResult, onDestroy, matchOptions, times = ROOM_TIMES, now = Date.now, log = () => {}, blocked = () => null }) {
  const members = new Map(); // userId -> member, insertion order = join order
  const invites = new Map(); // userId -> { fromId, fromName, name, at, expiresAt, state: "pending" | "declined" }
  const cfg = { bots: 1, level: "normal", rounds: 2 };
  let phase = "lobby", hostId = ownerId, session = null, participants = null, lastResult = null;
  let lastActivity = now(), endedAt = 0, startedAt = 0, matchIndex = 0, closed = false;

  const memberList = () => [...members.values()];
  const conns = () => memberList().filter((m) => m.conn).map((m) => m.conn);
  const send = (m, obj) => m.conn?.send(JSON.stringify(obj));
  const touch = () => { lastActivity = now(); };

  function view() {
    return {
      t: "room", code, phase, host: hostId, ...cfg,
      members: memberList().map((m) => ({ userId: m.userId, name: m.name, characterId: m.characterId, ready: m.ready, connected: !!m.conn, slot: m.slot })),
      participants: participants?.map(({ characterId, name, userId, bot }, slot) => ({ slot, characterId, name, userId, bot })) ?? null,
      result: lastResult,
      capacity: MAX_PARTICIPANTS, maxBots: Math.max(0, MAX_PARTICIPANTS - members.size), notice: blocked(),
      invites: [...invites.entries()].filter(([, v]) => v.expiresAt > now()).map(([userId, v]) => ({ userId, name: v.name, state: v.state, fromId: v.fromId })),
    };
  }
  const broadcast = () => { const text = JSON.stringify(view()); for (const c of conns()) c.send(text); };

  function canJoin(userId) {
    if (closed) return { ok: false, reason: "gone" };
    const m = members.get(userId);
    if (phase === "playing") return m && m.slot !== null ? { ok: true } : { ok: false, reason: "in_progress" };
    if (m) return { ok: true };
    return members.size < MAX_PARTICIPANTS ? { ok: true } : { ok: false, reason: "full" }; // bots make room for people
  }

  function join(conn) {
    const { userId, name } = conn.identity;
    const allowed = canJoin(userId);
    if (!allowed.ok) return { code: allowed.reason === "gone" ? 4404 : allowed.reason === "full" ? 4429 : 4403, reason: allowed.reason };
    let m = members.get(userId);
    if (m?.conn && m.conn !== conn) m.conn.close(4409, "replaced");
    invites.delete(userId);
    if (!m) {
      m = { userId, name: name || "Jugador", characterId: BOT_ORDER[members.size % BOT_ORDER.length], ready: false, conn: null, joinedAt: now(), slot: null, timer: null };
      members.set(userId, m);
      cfg.bots = Math.min(cfg.bots, MAX_PARTICIPANTS - members.size);
    }
    clearTimeout(m.timer); m.timer = null;
    m.conn = conn;
    conn.needsKey = true;
    conn.onMessage = (msg) => onMessage(m, msg);
    conn.onClose = () => onDisconnect(m, conn);
    send(m, { t: "welcome", p: PROTOCOL, room: code, you: { userId, slot: m.slot, lastSeq: m.slot !== null && session ? session.lastSeq(m.slot) : -1 }, serverTime: now() });
    touch(); broadcast();
    return null;
  }

  function onMessage(m, msg) {
    if (msg.t === "i") { if (phase === "playing" && m.slot !== null) session.input(m.slot, msg.frames); return; }
    if (msg.t === "ping") { send(m, { t: "pong", c: msg.c, s: now() }); return; }
    touch();
    if (msg.t === "leave") return leave(m, 1000, "leave");
    if (phase === "playing") return;
    if (msg.t === "ready" && phase === "ended") { m.ready = msg.on; return broadcast(); } // "Listo para la revancha"
    if (msg.t === "rematch" && phase === "ended") {
      if (m.userId !== hostId) return; // only the host moves everyone back; guests keep reading the results
      phase = "lobby"; m.ready = false;
      for (const x of members.values()) x.slot = null;
      participants = null; return broadcast();
    }
    if (phase !== "lobby") return;
    if (msg.t === "pick") m.characterId = msg.characterId;
    else if (msg.t === "ready") m.ready = msg.on;
    else if (msg.t === "bots" && m.userId === hostId) Object.assign(cfg, { bots: Math.min(msg.count, MAX_PARTICIPANTS - members.size), level: msg.level, rounds: msg.rounds });
    else if (msg.t === "start" && m.userId === hostId) return start();
    broadcast();
  }

  function start() {
    const why = blocked();
    if (why) { send(members.get(hostId), { t: "notice", code: why }); return broadcast(); }
    const list = memberList();
    if (list.length + cfg.bots < 2 || list.some((x) => !x.conn || !x.ready)) return broadcast();
    const seed = randomInt(1, 0xffffffff);
    participants = list.map((x) => ({ characterId: x.characterId, name: x.name, userId: x.userId, bot: null }));
    const seen = {};
    for (let i = 0; i < cfg.bots; i++) {
      const id = BOT_ORDER[(seed + i) % BOT_ORDER.length];
      seen[id] = (seen[id] ?? 0) + 1;
      participants.push({ characterId: id, name: `${BOT_NAMES[id]}${seen[id] > 1 ? ` ${seen[id]}` : ""} (bot)`, userId: null, bot: cfg.level });
    }
    list.forEach((x, slot) => { x.slot = slot; x.conn.needsKey = true; });
    phase = "playing"; startedAt = now(); lastResult = null;
    session = createBumpSession({ seed, participants, roundsToWin: cfg.rounds, matchOptions, recipients: conns, onEnd });
    broadcast();
    session.start();
  }

  async function onEnd(result) {
    phase = "ended"; endedAt = now(); matchIndex++;
    const rows = participants.map((p, slot) => ({ slot, userId: p.userId, bot: p.bot, characterId: p.characterId, name: p.name, forfeit: !!result.forfeit[slot] }));
    let matchKey = null;
    try { matchKey = await saveResult({ companyId, roomCode: code, matchIndex, participants: rows, ...result, winnerUserId: rows[result.winnerSlot]?.userId ?? null }); } catch (err) { log("bump.result.save_failed", { room: code, error: err?.code ?? "error" }); }
    lastResult = { matchKey, saved: !!matchKey, winnerSlot: result.winnerSlot, rounds: result.rounds, standings: result.standings };
    for (const x of members.values()) { x.ready = false; if (!x.conn) scheduleDrop(x); }
    broadcast();
  }

  function scheduleDrop(m) { clearTimeout(m.timer); m.timer = setTimeout(() => remove(m), times.lobbyDropMs); m.timer.unref?.(); }

  function onDisconnect(m, conn) {
    if (m.conn !== conn || closed) return;
    m.conn = null;
    if (phase === "playing" && m.slot !== null) {
      clearTimeout(m.timer);
      m.timer = setTimeout(() => { if (phase === "playing") forfeitMember(m); }, times.graceMs);
      m.timer.unref?.();
    } else scheduleDrop(m);
    broadcast();
  }

  function forfeitMember(m) {
    session.forfeit(m.slot);
    remove(m);
  }

  function leave(m, code, reason) {
    if (phase === "playing" && m.slot !== null) session.forfeit(m.slot);
    const c = m.conn;
    remove(m);
    c?.close(code, reason);
  }

  function remove(m) {
    if (!members.has(m.userId)) return;
    clearTimeout(m.timer);
    members.delete(m.userId);
    if (m.conn) { m.conn.onClose = null; m.conn.onMessage = null; }
    if (hostId === m.userId) hostId = (memberList().find((x) => x.conn) ?? memberList()[0])?.userId ?? null;
    if (!members.size) return close(4410, "empty");
    if (phase === "playing" && !memberList().some((x) => x.slot !== null)) return close(4410, "abandoned"); // only bots left: no result
    broadcast();
  }

  function close(code = 4410, reason = "closed") {
    if (closed) return;
    closed = true;
    session?.stop();
    for (const m of members.values()) {
      clearTimeout(m.timer);
      if (m.conn) { send(m, { t: "bye", reason }); m.conn.onClose = null; m.conn.close(code, reason); }
    }
    members.clear();
    onDestroy?.();
  }

  function expired(t) {
    if (phase === "lobby") return t - lastActivity > times.lobbyIdleMs;
    if (phase === "ended") return t - endedAt > times.endedKeepMs;
    return t - startedAt > times.matchCapMs;
  }

  // -> { invited: [ids], skipped: [{ userId, reason }] }. targets: [{ userId, name }] already checked for company and access.
  function invite({ fromId, fromName, targets }) {
    const t = now();
    const from = members.get(fromId);
    if (closed || !from) return { error: "not_found" };
    if (phase === "playing") return { error: "in_progress" };
    const why = blocked();
    if (why) return { error: why };
    const invited = [], skipped = [];
    for (const { userId, name } of targets) {
      const prev = invites.get(userId);
      if (members.has(userId)) skipped.push({ userId, reason: "member" });
      else if (members.size >= MAX_PARTICIPANTS) skipped.push({ userId, reason: "full" });
      else if (prev && prev.state === "pending" && t - prev.at < times.reinviteMs) skipped.push({ userId, reason: "recent" });
      else { invites.set(userId, { fromId, fromName, name, at: t, expiresAt: t + times.inviteMs, state: "pending" }); invited.push(userId); }
    }
    if (invited.length) { touch(); broadcast(); }
    return { invited, skipped };
  }

  // The caller's invitation to this room, with what joining would meet now. -> object or null.
  function inviteFor(userId, t = now()) {
    const v = invites.get(userId);
    if (closed || !v || v.state !== "pending" || v.expiresAt <= t) return null;
    const state = phase === "playing" ? "playing" : phase === "ended" ? "ended" : members.size >= MAX_PARTICIPANTS ? "full" : "lobby";
    return { fromId: v.fromId, fromName: v.fromName, at: v.at, expiresAt: v.expiresAt, state, members: members.size, bots: cfg.bots, capacity: MAX_PARTICIPANTS };
  }

  function decline(userId) {
    const v = invites.get(userId);
    if (!v || v.state !== "pending") return false;
    v.state = "declined"; broadcast();
    return true;
  }

  return {
    ownerId, companyId, canJoin, join, close, expired, invite, inviteFor, decline,
    hasInvite: (userId) => invites.has(userId),
    refresh: () => broadcast(),
    isMember: (userId) => members.has(userId),
    revoke: (userId) => { const m = members.get(userId); if (m) leave(m, 4403, "revoked"); },
    connectedUserIds: () => memberList().filter((m) => m.conn).map((m) => m.userId),
    get ended() { return closed; }, get phase() { return phase; }, get session() { return session; }, get size() { return members.size; },
    view,
  };
}
