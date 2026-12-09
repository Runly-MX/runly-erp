// bump-net/1: messages between the Bump client and the authoritative games server (F04 spec §4). Shared by both sides so
// the client builds exactly what the server accepts. Client messages are untrusted: parseClientMessage() returns null for
// anything that is not one well-formed message, and the server counts that as a strike.
import { INPUT } from "../constants.js";
import { BOT_LEVEL_IDS } from "../bots/levels.js";

export const PROTOCOL = 1;
export const CHARACTER_IDS = Object.freeze(["splash", "berry", "mint", "grape", "sunny"]);
export const MAX_PARTICIPANTS = 8;
export const ROUNDS_OPTIONS = Object.freeze([1, 2, 3]);
export const INPUT_FRAMES_PER_MESSAGE = 4;
export const MAX_MESSAGE_BYTES = 1024;

// WebSocket close codes (4000-4999 are application codes).
export const CLOSE = Object.freeze({
  normal: 1000, goingAway: 1001,
  badProtocol: 4400, unauthorized: 4401, forbidden: 4403, roomGone: 4404, authTimeout: 4408,
  replaced: 4409, abuse: 4008, slow: 4009, roomClosed: 4410, disabled: 4423, serverFull: 4429,
});

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const A = INPUT.axisMax;

// -> { t, ...fields } normalized, or null.
export function parseClientMessage(text) {
  if (typeof text !== "string" || text.length > MAX_MESSAGE_BYTES) return null;
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.t !== "string") return null;
  switch (m.t) {
    case "auth":
      return m.p === PROTOCOL && typeof m.ticket === "string" && m.ticket.length > 20 && m.ticket.length <= 512 ? { t: "auth", ticket: m.ticket } : null;
    case "i": {
      const f = m.f;
      if (!isInt(m.s, 0, 0xfffffff0) || !Array.isArray(f) || f.length === 0 || f.length % 3 || f.length > 3 * INPUT_FRAMES_PER_MESSAGE) return null;
      const frames = [];
      for (let k = 0; k < f.length; k += 3) {
        const [mx, my, b] = [f[k], f[k + 1], f[k + 2]];
        if (!isInt(mx, -A, A) || !isInt(my, -A, A) || !isInt(b, 0, 255)) return null;
        frames.push({ seq: m.s + k / 3, mx, my, buttons: b & INPUT.MASK });
      }
      return { t: "i", frames };
    }
    case "pick":
      return CHARACTER_IDS.includes(m.characterId) ? { t: "pick", characterId: m.characterId } : null;
    case "ready":
      return typeof m.on === "boolean" ? { t: "ready", on: m.on } : null;
    case "bots":
      return isInt(m.count, 0, MAX_PARTICIPANTS - 1) && BOT_LEVEL_IDS.includes(m.level) && ROUNDS_OPTIONS.includes(m.rounds) ? { t: "bots", count: m.count, level: m.level, rounds: m.rounds } : null;
    case "start": case "rematch": case "leave":
      return { t: m.t };
    case "ping":
      return Number.isFinite(m.c) ? { t: "ping", c: m.c } : null;
    default:
      return null;
  }
}

// Client side builders (kept here so both sides agree on the shape).
export const authMessage = (ticket) => JSON.stringify({ t: "auth", p: PROTOCOL, ticket });
export const inputMessage = (firstSeq, frames) => JSON.stringify({ t: "i", s: firstSeq, f: frames.flatMap((x) => [x.mx, x.my, x.buttons]) });
