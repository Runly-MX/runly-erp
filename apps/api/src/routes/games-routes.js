// Runly Games REST (Bump F04 spec §3, §6, §8, §11): rooms, connection tickets, invitations, the company multiplayer
// switch (P4) and match history (P7). Every route runs with the active company; the socket itself only accepts tickets.
import { Hono } from "hono";
import { isRoomCode } from "../games/core/rooms.js";
import { GAMES_WS_PATH } from "../games/index.js";

const TICKETS_PER_MINUTE = 20;
const ROOMS_PER_MINUTE = 6;
const MAX_INVITES = 7;
const ERRORS = {
  not_found: [404, "La sala no existe o ya terminó."],
  in_progress: [409, "La partida ya empezó."],
  full: [409, "La sala está llena."],
  server_full: [503, "No hay salas disponibles ahora. Intenta en unos minutos."],
  company_full: [429, "Tu empresa alcanzó el máximo de salas abiertas."],
  disabled: [403, "El multijugador está desactivado en esta empresa."],
  off: [503, "El multijugador no está disponible en esta instancia."],
  rate: [429, "Demasiados intentos. Espera un momento."],
};
const fail = (c, key) => c.json({ error: ERRORS[key][1], code: key }, ERRORS[key][0]);

// In-memory per-user rate limit (the games server is per process too).
function limiter(perMinute) {
  const hits = new Map();
  return (key) => {
    const t = Date.now();
    const list = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (list.length >= perMinute) { hits.set(key, list); return false; }
    list.push(t); hits.set(key, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < 60_000)) hits.delete(k);
    return true;
  };
}

export async function bumpMultiplayerEnabled(prisma, companyId) {
  const row = await prisma.gameCompanySettings.findUnique({ where: { companyId }, select: { bumpMultiplayer: true } });
  return row?.bumpMultiplayer ?? true;
}

// Active members among userIds (for invitations and the periodic re-check). -> Set of ids.
export async function activeMembers(prisma, companyId, userIds) {
  if (!userIds.length) return new Set();
  const rows = await prisma.membership.findMany({
    where: { companyId, userId: { in: userIds }, enabled: true, user: { enabled: true, isBot: false } },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
}

export function createGamesRouter({ prisma, games, requireActiveCompany, requirePermission, notificationService }) {
  const router = new Hono();
  const ticketLimit = limiter(TICKETS_PER_MINUTE);
  const roomLimit = limiter(ROOMS_PER_MINUTE);

  async function gate(c) {
    if (!games) return "off";
    if (!(await bumpMultiplayerEnabled(prisma, c.get("companyId")))) return "disabled";
    return null;
  }
  const nameOf = (c) => c.get("userContext")?.profile?.displayName || "Jugador";

  router.get("/games/bump/net-check", requireActiveCompany, async (c) => {
    const enabled = !!games && (await bumpMultiplayerEnabled(prisma, c.get("companyId")));
    return c.json({ realtime: !!games, enabled, wsPath: GAMES_WS_PATH, protocol: 1 });
  });

  router.post("/games/bump/rooms", requireActiveCompany, async (c) => {
    const blocked = await gate(c);
    if (blocked) return fail(c, blocked);
    if (!roomLimit(c.get("userId"))) return fail(c, "rate");
    const out = games.createRoom({ companyId: c.get("companyId"), userId: c.get("userId") });
    if (out.error) return fail(c, out.error);
    return c.json({ code: out.code, existing: out.existing }, out.existing ? 200 : 201);
  });

  router.post("/games/bump/rooms/:code/ticket", requireActiveCompany, async (c) => {
    const code = String(c.req.param("code") ?? "").toUpperCase();
    if (!isRoomCode(code)) return fail(c, "not_found");
    const blocked = await gate(c);
    if (blocked) return fail(c, blocked);
    if (!ticketLimit(c.get("userId"))) return fail(c, "rate");
    const out = games.issueTicket({ code, userId: c.get("userId"), companyId: c.get("companyId"), name: nameOf(c) });
    if (out.error) return fail(c, out.error);
    c.header("Cache-Control", "no-store");
    return c.json({ ticket: out.ticket, wsPath: GAMES_WS_PATH, protocol: 1 });
  });

  router.post("/games/bump/rooms/:code/invite", requireActiveCompany, async (c) => {
    const code = String(c.req.param("code") ?? "").toUpperCase();
    const companyId = c.get("companyId"), userId = c.get("userId");
    const blocked = await gate(c);
    if (blocked) return fail(c, blocked);
    const room = isRoomCode(code) ? games.rooms.get(code) : null;
    if (!room || room.companyId !== companyId || !room.handler.view().members.some((m) => m.userId === userId)) return fail(c, "not_found");
    const body = await c.req.json().catch(() => ({}));
    const ids = [...new Set(Array.isArray(body?.userIds) ? body.userIds.filter((x) => typeof x === "string" && x !== userId) : [])].slice(0, MAX_INVITES);
    if (!ids.length) return c.json({ error: "Elige al menos a una persona.", code: "empty" }, 400);
    if (!roomLimit(`invite:${userId}`)) return fail(c, "rate");
    const allowed = [...(await activeMembers(prisma, companyId, ids))];
    if (allowed.length && notificationService?.publish) {
      await notificationService.publish({
        companyId, actorId: userId,
        input: {
          eventType: "games.bump.invite", title: `${nameOf(c)} te invita a Runly Bump`, body: `Sala ${code}. Entra desde Runly Games.`,
          link: `/app/home?juego=bump&sala=${code}`, recipients: { userIds: allowed }, channels: ["in_app"], priority: "normal",
          sourceType: "games", sourceId: code, dedupeKey: `games.bump.invite:${code}:${userId}`, expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });
    }
    return c.json({ invited: allowed.length });
  });

  router.get("/games/bump/settings", requireActiveCompany, async (c) => {
    const tenant = c.get("tenantContext");
    return c.json({ multiplayer: await bumpMultiplayerEnabled(prisma, c.get("companyId")), canManage: !!(tenant?.isAdmin || tenant?.permissionSet?.has("company.profile.update")), realtime: !!games });
  });

  router.put("/games/bump/settings", requirePermission("company.profile.update"), async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.multiplayer !== "boolean") return c.json({ error: "Valor inválido.", code: "invalid" }, 400);
    const companyId = c.get("companyId");
    await prisma.gameCompanySettings.upsert({
      where: { companyId }, create: { companyId, bumpMultiplayer: body.multiplayer, updatedById: c.get("userId") },
      update: { bumpMultiplayer: body.multiplayer, updatedById: c.get("userId") },
    });
    if (!body.multiplayer) games?.closeCompany(companyId);
    return c.json({ multiplayer: body.multiplayer });
  });

  // The caller's own finished matches in the active company (history only, P7).
  router.get("/games/bump/history", requireActiveCompany, async (c) => {
    const userId = c.get("userId");
    const rows = await prisma.$queryRaw`
      SELECT id, mode, room_code AS "roomCode", rounds, standings, participants, winner_user_id AS "winnerUserId", ended_at AS "endedAt"
      FROM game_match_result
      WHERE company_id = ${c.get("companyId")}::uuid AND game = 'bump' AND participants @> ${JSON.stringify([{ userId }])}::jsonb
      ORDER BY ended_at DESC LIMIT 20`;
    return c.json({ items: rows });
  });

  return router;
}

// Result writer for the games server: idempotent on matchKey. -> matchKey.
export function createResultWriter(prisma, processKey) {
  return async (r) => {
    const matchKey = `${processKey}:${r.roomCode}:${r.matchIndex}`;
    await prisma.gameMatchResult.createMany({
      data: [{
        companyId: r.companyId, game: "bump", mode: "last-bump-standing", matchKey, roomCode: r.roomCode, seed: BigInt(r.seed >>> 0),
        participants: r.participants, standings: r.standings, rounds: r.rounds, winnerUserId: r.winnerUserId, inputHash: r.inputHash,
        finalHash: r.finalHash, startedAt: r.startedAt, endedAt: r.endedAt,
      }],
      skipDuplicates: true,
    });
    return matchKey;
  };
}
