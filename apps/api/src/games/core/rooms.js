// In-memory room registry shared by realtime games (F04 spec §3, §6). Generic: a room is { code, companyId, ownerId, game,
// handler }; the handler holds the game's rules. Capacity per process and per company, one live room per owner, a
// periodic sweep that expires rooms and re-checks membership of connected users (one query per company per minute).
import { randomInt } from "node:crypto";
import { GAMES_LIMITS } from "./limits.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function newRoomCode(length = 8) {
  let s = "";
  for (let i = 0; i < length; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export const isRoomCode = (v) => typeof v === "string" && /^[A-HJ-NP-Z2-9]{8}$/.test(v);

export function createRoomRegistry({ limits = GAMES_LIMITS, checkMembers = null, sweepMs = 5000, memberCheckMs = 60_000 } = {}) {
  const rooms = new Map();
  let lastMemberCheck = Date.now();

  // factory(code) -> handler with: ownerId, companyId, expired(now) -> bool, close(code, reason), connectedUserIds()
  function create({ companyId, ownerId, game, factory }) {
    for (const r of rooms.values()) if (r.ownerId === ownerId && r.game === game && !r.handler.ended) return { room: r, existing: true };
    if (rooms.size >= limits.maxRooms) return { error: "server_full" };
    let inCompany = 0;
    for (const r of rooms.values()) if (r.companyId === companyId) inCompany++;
    if (inCompany >= limits.roomsPerCompany) return { error: "company_full" };
    let code;
    do code = newRoomCode(); while (rooms.has(code));
    const room = { code, companyId, ownerId, game, createdAt: Date.now(), handler: null };
    room.handler = factory(code, () => rooms.delete(code));
    rooms.set(code, room);
    return { room };
  }

  const get = (code) => (isRoomCode(code) ? rooms.get(code) ?? null : null);

  function closeCompany(companyId, code, reason) {
    for (const r of [...rooms.values()]) if (r.companyId === companyId) r.handler.close(code, reason);
  }

  async function sweep() {
    const now = Date.now();
    for (const r of [...rooms.values()]) if (r.handler.expired(now)) r.handler.close(4410, "expired");
    if (!checkMembers || now - lastMemberCheck < memberCheckMs) return;
    lastMemberCheck = now;
    const byCompany = new Map();
    for (const r of rooms.values()) {
      const ids = r.handler.connectedUserIds();
      if (ids.length) byCompany.set(r.companyId, [...(byCompany.get(r.companyId) ?? []), ...ids]);
    }
    for (const [companyId, ids] of byCompany) {
      let active;
      try { active = await checkMembers(companyId, [...new Set(ids)]); } catch { continue; } // DB hiccup: keep players, retry next minute
      if (active === false) { closeCompany(companyId, 4423, "disabled"); continue; }
      for (const r of rooms.values()) if (r.companyId === companyId) for (const id of r.handler.connectedUserIds()) if (!active.has(id)) r.handler.revoke(id);
    }
  }

  const timer = setInterval(() => { sweep(); }, sweepMs);
  timer.unref?.();

  function closeAll(code = 4410, reason = "shutdown") {
    clearInterval(timer);
    for (const r of [...rooms.values()]) r.handler.close(code, reason);
  }

  return { create, get, closeCompany, sweep, closeAll, get size() { return rooms.size; }, list: () => [...rooms.values()] };
}
