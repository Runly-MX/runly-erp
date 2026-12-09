// Who can play Runly Bump online (F05 spec §10). One instance mode, then company and person gates, always enforced here;
// the client only mirrors the answer of GET /games/bump/access.
//   labs     any active member (F04 behaviour); default outside production
//   preview  only companies in RUNLY_GAMES_PREVIEW_COMPANIES; inside them, the members an admin picked
//   off      nobody; default in production, so nothing turns on until the operator chooses
const MODES = new Set(["labs", "preview", "off"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PREVIEW_MAX_MEMBERS = 50;

export function bumpAccessMode(env = process.env) {
  const v = String(env.RUNLY_GAMES_BUMP_ACCESS ?? (env.NODE_ENV === "production" ? "off" : "labs")).trim().toLowerCase();
  return MODES.has(v) ? v : "off"; // a typo never opens access
}

export const previewCompanies = (env = process.env) =>
  new Set(String(env.RUNLY_GAMES_PREVIEW_COMPANIES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => UUID.test(s)));

const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && UUID.test(x)) : []);

export function createBumpAccess({ prisma, env = process.env }) {
  const mode = bumpAccessMode(env);
  const companies = previewCompanies(env);

  async function settings(companyId) {
    const row = await prisma.gameCompanySettings.findUnique({ where: { companyId }, select: { bumpMultiplayer: true, leaderboards: true, previewUserIds: true } });
    return { multiplayer: row?.bumpMultiplayer ?? true, leaderboards: row?.leaderboards ?? false, previewUserIds: ids(row?.previewUserIds) };
  }

  const companyInPreview = (companyId) => mode === "preview" && companies.has(String(companyId).toLowerCase());

  // -> { online, shell, reason } for one person. `shell`: may open the game at all (solo, settings) without Labs.
  async function forUser({ companyId, userId, isAdmin = false }) {
    if (mode === "off") return { mode, online: false, shell: false, reason: "off", settings: null };
    const s = await settings(companyId);
    if (mode === "labs") return { mode, online: s.multiplayer, shell: false, reason: s.multiplayer ? null : "disabled", settings: s };
    if (!companyInPreview(companyId)) return { mode, online: false, shell: false, reason: "no_access", settings: s };
    const listed = s.previewUserIds.includes(userId);
    const online = listed && s.multiplayer;
    return { mode, online, shell: listed || isAdmin, reason: online ? null : listed ? "disabled" : "no_access", settings: s };
  }

  // Active, human members of the company who may play online. -> Set of ids, or false when the company may not play at all.
  async function playable(companyId, userIds) {
    if (mode === "off" || !userIds.length) return mode === "off" ? false : new Set();
    const s = await settings(companyId);
    if (!s.multiplayer) return false;
    let wanted = userIds;
    if (mode === "preview") {
      if (!companyInPreview(companyId)) return false;
      wanted = userIds.filter((id) => s.previewUserIds.includes(id));
      if (!wanted.length) return new Set();
    }
    const rows = await prisma.membership.findMany({
      where: { companyId, userId: { in: wanted }, enabled: true, user: { enabled: true, isBot: false } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  return { mode, companies, settings, forUser, playable, companyInPreview, cleanIds: (v) => [...new Set(ids(v))].slice(0, PREVIEW_MAX_MEMBERS) };
}
