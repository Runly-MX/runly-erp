// Short-lived, single-use connection tickets for the games socket (F04 spec §9). HMAC-SHA256 with a random key per
// process: a restart invalidates every ticket, which is right because live rooms do not survive a restart either. A
// ticket is bound to user, company and room; it is never logged.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const b64 = (buf) => Buffer.from(buf).toString("base64url");

export function createTicketIssuer({ ttlMs = 30_000, now = Date.now } = {}) {
  const key = randomBytes(32);
  const used = new Map(); // jti -> expiry
  const sign = (body) => createHmac("sha256", key).update(body).digest();

  function issue({ userId, companyId, room, name }) {
    const body = b64(JSON.stringify({ j: b64(randomBytes(16)), u: userId, c: companyId, r: room, n: String(name ?? "").slice(0, 60), e: now() + ttlMs }));
    return `${body}.${b64(sign(body))}`;
  }

  // -> { userId, companyId, room, name } or null (bad signature, expired, reused, malformed).
  function consume(ticket) {
    if (typeof ticket !== "string" || ticket.length > 512) return null;
    const [body, sig, extra] = ticket.split(".");
    if (!body || !sig || extra !== undefined) return null;
    const want = sign(body);
    let got;
    try { got = Buffer.from(sig, "base64url"); } catch { return null; }
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    let p;
    try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
    if (!p || typeof p.j !== "string" || !(p.e > now()) || used.has(p.j)) return null;
    used.set(p.j, p.e);
    return { userId: p.u, companyId: p.c, room: p.r, name: p.n };
  }

  function sweep() { const t = now(); for (const [j, e] of used) if (e <= t) used.delete(j); }

  return { issue, consume, sweep, get usedCount() { return used.size; } };
}
