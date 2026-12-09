// Runly Games REST (Bump F04 spec §3, §6, §8, §11; F05 spec §3, §5, §6, §10): access, rooms, connection tickets,
// invitations, company settings (multiplayer, leaderboards, Founder Preview members), statistics and maintenance.
// Every route runs with the active company; the socket itself only accepts tickets.
import { Hono } from "hono";
import { isRoomCode } from "../games/core/rooms.js";
import { GAMES_WS_PATH } from "../games/index.js";
import { LEADERBOARD_PERIODS, leaderboard, optInKey, personalStats } from "../games/stats.js";

const TICKETS_PER_MINUTE = 60; // F06-B: a phone on a bad network reconnects often; 20 locked a player out after ~20 drops in a minute
const ROOMS_PER_MINUTE = 6;
const INVITE_CALLS_PER_MINUTE = 12;
const MAX_INVITES = 7;
const ERRORS = {
  not_found: [404, "La sala ya no está disponible."],
  in_progress: [409, "La partida ya empezó."],
  full: [409, "La sala está llena."],
  server_full: [503, "No hay salas disponibles ahora. Intenta en unos minutos."],
  company_full: [429, "Tu empresa alcanzó el máximo de salas abiertas."],
  disabled: [403, "El multijugador está desactivado en esta empresa."],
  no_access: [403, "No tienes acceso a Runly Bump en línea."],
  off: [503, "El multijugador no está disponible en esta instancia."],
  draining: [503, "Mantenimiento programado: no se pueden iniciar partidas nuevas."],
  busy: [503, "Hay mucha carga en el servidor. Intenta en unos minutos."],
  rate: [429, "Demasiados intentos. Espera un momento."],
  leaderboards_off: [403, "Las clasificaciones no están activas en esta empresa."],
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

export function createGamesRouter({ prisma, games, access, requireActiveCompany, requirePermission, requireInstanceAdmin, notificationService }) {
  const router = new Hono();
  const ticketLimit = limiter(TICKETS_PER_MINUTE);
  const roomLimit = limiter(ROOMS_PER_MINUTE);
  const inviteLimit = limiter(INVITE_CALLS_PER_MINUTE);

  const ctx = (c) => ({ companyId: c.get("companyId"), userId: c.get("userId"), isAdmin: !!c.get("tenantContext")?.isAdmin });
  const canManage = (c) => { const t = c.get("tenantContext"); return !!(t?.isAdmin || t?.permissionSet?.has("company.profile.update")); };
  const nameOf = (c) => c.get("userContext")?.profile?.displayName || "Jugador";
  // -> null when the caller may play online now, else an error key.
  async function gate(c) {
    if (!games) return "off";
    const a = await access.forUser(ctx(c));
    return a.online ? null : a.reason ?? "no_access";
  }
  const ownRoom = (c, code) => {
    const room = isRoomCode(code) ? games?.rooms.get(code) : null;
    return room && room.companyId === c.get("companyId") ? room : null;
  };
  const markInviteRead = (userId, companyId, code) =>
    prisma.notification.updateMany({ where: { userId, readAt: null, sourceType: "games", sourceId: code, OR: [{ companyId }, { companyId: null }] }, data: { readAt: new Date() } }).catch(() => {});

  router.get("/games/bump/access", requireActiveCompany, async (c) => {
    const a = await access.forUser(ctx(c));
    return c.json({ mode: a.mode, online: !!games && a.online, shell: a.shell, reason: games ? a.reason : "off", realtime: !!games, canManage: canManage(c), draining: !!games?.draining });
  });

  router.get("/games/bump/net-check", requireActiveCompany, async (c) => {
    const blocked = await gate(c);
    return c.json({ realtime: !!games, enabled: !blocked, reason: blocked, wsPath: GAMES_WS_PATH, protocol: 1 });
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
    const { companyId, userId } = ctx(c);
    const invited = ownRoom(c, code)?.handler.hasInvite(userId);
    const out = games.issueTicket({ code, userId, companyId, name: nameOf(c) });
    if (out.error) return fail(c, out.error);
    if (invited) await markInviteRead(userId, companyId, code);
    c.header("Cache-Control", "no-store");
    return c.json({ ticket: out.ticket, wsPath: GAMES_WS_PATH, protocol: 1 });
  });

  router.post("/games/bump/rooms/:code/invite", requireActiveCompany, async (c) => {
    const code = String(c.req.param("code") ?? "").toUpperCase();
    const { companyId, userId } = ctx(c);
    const blocked = await gate(c);
    if (blocked) return fail(c, blocked);
    const room = ownRoom(c, code);
    if (!room || !room.handler.isMember(userId)) return fail(c, "not_found");
    const body = await c.req.json().catch(() => ({}));
    const ids = [...new Set(Array.isArray(body?.userIds) ? body.userIds.filter((x) => typeof x === "string" && x !== userId) : [])].slice(0, MAX_INVITES);
    if (!ids.length) return c.json({ error: "Elige al menos a una persona.", code: "empty" }, 400);
    if (!inviteLimit(userId)) return fail(c, "rate");
    const allowed = await access.playable(companyId, ids);
    if (allowed === false) return fail(c, "disabled");
    const ok = ids.filter((id) => allowed.has(id));
    const profiles = ok.length ? await prisma.userProfile.findMany({ where: { id: { in: ok } }, select: { id: true, displayName: true } }) : [];
    const out = room.handler.invite({ fromId: userId, fromName: nameOf(c), targets: profiles.map((p) => ({ userId: p.id, name: p.displayName || "Jugador" })) });
    if (out.error) return fail(c, out.error);
    const skipped = [...out.skipped, ...ids.filter((id) => !allowed.has(id)).map((id) => ({ userId: id, reason: "no_access" }))];
    if (out.invited.length && notificationService?.publish) {
      await notificationService.publish({
        companyId, actorId: userId,
        input: {
          eventType: "games.bump.invite", title: `${nameOf(c)} te invita a Runly Bump`, body: "Únete a su sala desde Runly Games.",
          link: `/app/home?juego=bump&sala=${code}`, recipients: { userIds: out.invited }, channels: ["in_app"], priority: "medium",
          sourceType: "games", sourceId: code, dedupeKey: `games.bump.invite:${code}`, expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });
    }
    return c.json({ invited: out.invited.length, skipped });
  });

  // Coworkers the caller may invite: active human members of the company who can play now (not the chat picker, which
  // filters by chat access).
  router.get("/games/bump/invitable", requireActiveCompany, async (c) => {
    const { companyId, userId } = ctx(c);
    if (await gate(c)) return c.json({ items: [] });
    const rows = await prisma.membership.findMany({
      where: { companyId, enabled: true, userId: { not: userId }, user: { enabled: true, isBot: false } },
      select: { user: { select: { id: true, displayName: true } } }, take: 300,
    });
    const allowed = await access.playable(companyId, rows.map((r) => r.user.id));
    const items = allowed === false ? [] : rows.filter((r) => allowed.has(r.user.id)).map((r) => ({ userId: r.user.id, name: r.user.displayName || "Jugador" }));
    items.sort((a, b) => a.name.localeCompare(b.name, "es"));
    return c.json({ items });
  });

  router.get("/games/bump/invitations", requireActiveCompany, async (c) => {
    if (await gate(c)) return c.json({ items: [] });
    return c.json({ items: games.invitationsFor({ companyId: c.get("companyId"), userId: c.get("userId") }) });
  });

  router.post("/games/bump/invitations/:code/decline", requireActiveCompany, async (c) => {
    const code = String(c.req.param("code") ?? "").toUpperCase();
    const { companyId, userId } = ctx(c);
    const room = ownRoom(c, code);
    const declined = !!room?.handler.decline(userId);
    await markInviteRead(userId, companyId, code);
    return c.json({ declined });
  });

  router.get("/games/bump/settings", requireActiveCompany, async (c) => {
    const companyId = c.get("companyId");
    const s = await access.settings(companyId);
    const manage = canManage(c);
    const members = manage && s.previewUserIds.length
      ? await prisma.userProfile.findMany({ where: { id: { in: s.previewUserIds } }, select: { id: true, displayName: true } })
      : [];
    return c.json({
      multiplayer: s.multiplayer, leaderboards: s.leaderboards, canManage: manage, realtime: !!games, mode: access.mode,
      preview: { active: access.companyInPreview(companyId), members: manage ? members.map((m) => ({ userId: m.id, name: m.displayName })) : [] },
    });
  });

  router.put("/games/bump/settings", requirePermission("company.profile.update"), async (c) => {
    const body = await c.req.json().catch(() => null);
    const data = {};
    if (body?.multiplayer !== undefined) { if (typeof body.multiplayer !== "boolean") return c.json({ error: "Valor inválido.", code: "invalid" }, 400); data.bumpMultiplayer = body.multiplayer; }
    if (body?.leaderboards !== undefined) { if (typeof body.leaderboards !== "boolean") return c.json({ error: "Valor inválido.", code: "invalid" }, 400); data.leaderboards = body.leaderboards; }
    const companyId = c.get("companyId");
    if (body?.previewUserIds !== undefined) {
      if (!Array.isArray(body.previewUserIds)) return c.json({ error: "Valor inválido.", code: "invalid" }, 400);
      const wanted = access.cleanIds(body.previewUserIds);
      const active = wanted.length ? await prisma.membership.findMany({ where: { companyId, userId: { in: wanted }, enabled: true, user: { enabled: true, isBot: false } }, select: { userId: true } }) : [];
      const set = new Set(active.map((r) => r.userId));
      data.previewUserIds = wanted.filter((id) => set.has(id));
    }
    if (!Object.keys(data).length) return c.json({ error: "Nada que cambiar.", code: "invalid" }, 400);
    const row = await prisma.gameCompanySettings.upsert({ where: { companyId }, create: { companyId, ...data, updatedById: c.get("userId") }, update: { ...data, updatedById: c.get("userId") } });
    if (data.bumpMultiplayer === false) games?.closeCompany(companyId);
    if (data.previewUserIds && access.mode === "preview" && games) {
      const keep = new Set(data.previewUserIds);
      for (const r of games.rooms.list()) if (r.companyId === companyId) for (const id of r.handler.connectedUserIds()) if (!keep.has(id)) r.handler.revoke(id);
    }
    return c.json({ multiplayer: row.bumpMultiplayer, leaderboards: row.leaderboards, previewUserIds: row.previewUserIds });
  });

  // The caller's own finished matches in the active company.
  router.get("/games/bump/history", requireActiveCompany, async (c) => {
    if (access.mode === "off") return c.json({ items: [] });
    const userId = c.get("userId");
    const rows = await prisma.$queryRaw`
      SELECT id, mode, room_code AS "roomCode", rounds, standings, participants, winner_user_id AS "winnerUserId", ended_at AS "endedAt"
      FROM game_match_result
      WHERE company_id = ${c.get("companyId")}::uuid AND game = 'bump' AND participants @> ${JSON.stringify([{ userId }])}::jsonb
      ORDER BY ended_at DESC LIMIT 20`;
    return c.json({ items: rows });
  });

  router.get("/games/bump/stats", requireActiveCompany, async (c) => {
    const { companyId, userId } = ctx(c);
    if (access.mode === "off") return fail(c, "off");
    const [stats, s, pref] = await Promise.all([
      personalStats(prisma, { companyId, userId }),
      access.settings(companyId),
      prisma.userPreference.findUnique({ where: { userId_key: { userId, key: optInKey(companyId) } }, select: { value: true } }),
    ]);
    return c.json({ ...stats, leaderboards: s.leaderboards, optIn: pref?.value === true });
  });

  router.get("/games/bump/leaderboard", requireActiveCompany, async (c) => {
    const companyId = c.get("companyId");
    if (access.mode === "off") return fail(c, "off");
    if (!(await access.settings(companyId)).leaderboards) return fail(c, "leaderboards_off");
    const period = LEADERBOARD_PERIODS.includes(c.req.query("period")) ? c.req.query("period") : "week";
    return c.json({ period, items: await leaderboard(prisma, { companyId, period }) });
  });

  router.put("/games/bump/leaderboard/opt-in", requireActiveCompany, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.on !== "boolean") return c.json({ error: "Valor inválido.", code: "invalid" }, 400);
    const { companyId, userId } = ctx(c);
    const key = optInKey(companyId);
    await prisma.userPreference.upsert({ where: { userId_key: { userId, key } }, create: { userId, key, value: body.on }, update: { value: body.on } });
    return c.json({ optIn: body.on });
  });

  // Instance maintenance (F05 spec §6): stop new rooms and starts before a planned API restart.
  router.get("/games/admin/status", requireActiveCompany, requireInstanceAdmin, (c) =>
    c.json({ realtime: !!games, mode: access.mode, ...(games ? games.stats() : {}) }));

  router.put("/games/admin/maintenance", requireActiveCompany, requireInstanceAdmin, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.draining !== "boolean") return c.json({ error: "Valor inválido.", code: "invalid" }, 400);
    if (!games) return fail(c, "off");
    games.setDraining(body.draining);
    return c.json(games.stats());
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
