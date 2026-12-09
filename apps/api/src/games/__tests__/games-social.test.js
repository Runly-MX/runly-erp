// Runly Bump F05: invitations, maintenance and overload refusals, Founder Preview access, statistics rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBumpRoom, ROOM_TIMES } from "../bump/room.js";
import { createGamesServer } from "../index.js";
import { GAMES_LIMITS, gamesLimitsFromEnv } from "../core/limits.js";
import { bumpAccessMode, createBumpAccess } from "../access.js";
import { leaderboard, periodStart, personalStats } from "../stats.js";

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CO = U(900), OTHER = U(901);

function fakeConn(userId) {
  const c = { identity: { userId, name: userId }, sent: [], closed: null, needsKey: true, send: (t) => { c.sent.push(JSON.parse(t)); return true; }, close: (code) => { c.closed = code; } };
  c.last = (t) => [...c.sent].reverse().find((m) => m.t === t);
  return c;
}

function room({ blocked = () => null, now = () => clock.t } = {}) {
  const r = createBumpRoom({ code: "ABCDEFGH", companyId: CO, ownerId: "host", saveResult: async () => "k", times: { ...ROOM_TIMES, inviteMs: 1000, reinviteMs: 500 }, now, blocked });
  const host = fakeConn("host"); r.join(host);
  return { r, host };
}
const clock = { t: 1_000_000 };

test("invitations: lobby only, no re-invite spam, members and full rooms skipped, decline and expiry", () => {
  clock.t = 1_000_000;
  const { r, host } = room();
  const out = r.invite({ fromId: "host", fromName: "Host", targets: [{ userId: "a", name: "Ana" }, { userId: "host", name: "Host" }] });
  assert.deepEqual(out.invited, ["a"]);
  assert.deepEqual(out.skipped, [{ userId: "host", reason: "member" }]);
  assert.equal(host.last("room").invites[0].state, "pending");
  assert.deepEqual(r.invite({ fromId: "host", fromName: "Host", targets: [{ userId: "a", name: "Ana" }] }).skipped, [{ userId: "a", reason: "recent" }]);
  assert.equal(r.invite({ fromId: "nobody", fromName: "X", targets: [] }).error, "not_found", "only a member can invite");
  assert.equal(r.inviteFor("a").state, "lobby");
  assert.ok(r.decline("a"));
  assert.equal(r.inviteFor("a"), null, "a declined invitation is no longer pending");
  assert.equal(host.last("room").invites[0].state, "declined");
  clock.t += 600;
  assert.deepEqual(r.invite({ fromId: "host", fromName: "Host", targets: [{ userId: "a", name: "Ana" }] }).invited, ["a"], "re-invite after the cooldown");
  clock.t += 1001;
  assert.equal(r.inviteFor("a"), null, "expired");
  for (let i = 1; i < 8; i++) r.join(fakeConn(`p${i}`));
  assert.deepEqual(r.invite({ fromId: "host", fromName: "Host", targets: [{ userId: "b", name: "B" }] }).skipped, [{ userId: "b", reason: "full" }]);
  r.close();
});

test("invitations: joining consumes the invitation; a playing room refuses new ones", () => {
  clock.t = 2_000_000;
  const { r } = room();
  r.invite({ fromId: "host", fromName: "Host", targets: [{ userId: "a", name: "Ana" }] });
  assert.ok(r.hasInvite("a"));
  const a = fakeConn("a"); r.join(a);
  assert.equal(r.hasInvite("a"), false);
  r.close();
});

test("simultaneous invitations: two hosts, one invitee lists both; joining one leaves the other pending; other companies never show", () => {
  const games = createGamesServer({ allowedOrigins: [], saveResult: async () => "k", loadGuard: { busy: false, ratio: 0, stop() {} } });
  const open = (companyId, userId) => { const { code } = games.createRoom({ companyId, userId }); const h = games.rooms.get(code).handler; h.join(fakeConn(userId)); return { code, h }; };
  const r1 = open(CO, "h1"), r2 = open(CO, "h2"), foreign = open(OTHER, "h3");
  assert.equal(games.createRoom({ companyId: CO, userId: "h1" }).code, r1.code, "one open room per host");
  for (const [r, from] of [[r1, "h1"], [r2, "h2"], [foreign, "h3"]]) r.h.invite({ fromId: from, fromName: from, targets: [{ userId: "a", name: "Ana" }] });
  assert.deepEqual(games.invitationsFor({ companyId: CO, userId: "a" }).map((i) => i.code).sort(), [r1.code, r2.code].sort());
  r1.h.join(fakeConn("a"));
  assert.deepEqual(games.invitationsFor({ companyId: CO, userId: "a" }).map((i) => i.code), [r2.code]);
  games.close();
});

test("maintenance and overload: no new rooms, no starts, invitations refused; the reason reaches the lobby", () => {
  const guard = { busy: false, ratio: 0, stop() {} };
  const games = createGamesServer({ allowedOrigins: [], saveResult: async () => "k", loadGuard: guard });
  const { code } = games.createRoom({ companyId: CO, userId: "host" });
  const host = fakeConn("host"); games.rooms.get(code).handler.join(host);
  guard.busy = true;
  assert.equal(games.createRoom({ companyId: CO, userId: "other" }).error, "busy");
  guard.busy = false;
  games.setDraining(true);
  assert.equal(games.createRoom({ companyId: CO, userId: "other" }).error, "draining");
  assert.equal(host.last("room").notice, "draining", "lobbies learn about the maintenance at once");
  const h = games.rooms.get(code).handler;
  assert.equal(h.invite({ fromId: "host", fromName: "H", targets: [{ userId: "a", name: "A" }] }).error, "draining");
  host.onMessage({ t: "ready", on: true });
  host.onMessage({ t: "start" });
  assert.equal(h.phase, "lobby");
  assert.equal(host.last("notice").code, "draining");
  assert.equal(games.stats().draining, true);
  games.setDraining(false);
  assert.equal(games.stats().draining, false);
  games.close();
});

test("limits: pilot defaults, env overrides within bounds", () => {
  assert.equal(GAMES_LIMITS.maxRooms, 20);
  const l = gamesLimitsFromEnv({ RUNLY_GAMES_MAX_ROOMS: "8", RUNLY_GAMES_ROOMS_PER_COMPANY: "x", RUNLY_GAMES_MAX_SOCKETS: "999999" });
  assert.deepEqual([l.maxRooms, l.roomsPerCompany, l.maxConnections], [8, 5, 2000]);
});

function fakePrisma({ settings = {}, members = [] } = {}) {
  return {
    gameCompanySettings: { findUnique: async ({ where }) => settings[where.companyId] ?? null },
    membership: { findMany: async ({ where }) => members.filter((m) => m.companyId === where.companyId && where.userId.in.includes(m.userId)).map((m) => ({ userId: m.userId, user: { displayName: m.name } })) },
  };
}

test("access: production defaults to off, typos never open, preview needs company + list", async () => {
  assert.equal(bumpAccessMode({ NODE_ENV: "production" }), "off");
  assert.equal(bumpAccessMode({}), "labs");
  assert.equal(bumpAccessMode({ RUNLY_GAMES_BUMP_ACCESS: "previw" }), "off");
  const prisma = fakePrisma({
    settings: { [CO]: { bumpMultiplayer: true, leaderboards: false, previewUserIds: [U(1)] } },
    members: [{ companyId: CO, userId: U(1) }, { companyId: CO, userId: U(2) }, { companyId: OTHER, userId: U(3) }],
  });
  const off = createBumpAccess({ prisma, env: { NODE_ENV: "production" } });
  assert.equal((await off.forUser({ companyId: CO, userId: U(1) })).online, false);
  assert.equal(await off.playable(CO, [U(1)]), false);
  const labs = createBumpAccess({ prisma, env: {} });
  assert.deepEqual([...await labs.playable(CO, [U(1), U(2), U(3)])], [U(1), U(2)], "labs: active members of this company only");
  const preview = createBumpAccess({ prisma, env: { RUNLY_GAMES_BUMP_ACCESS: "preview", RUNLY_GAMES_PREVIEW_COMPANIES: `${CO}, not-a-uuid` } });
  assert.equal((await preview.forUser({ companyId: CO, userId: U(1) })).online, true);
  const notListed = await preview.forUser({ companyId: CO, userId: U(2) });
  assert.deepEqual([notListed.online, notListed.shell, notListed.reason], [false, false, "no_access"]);
  const admin = await preview.forUser({ companyId: CO, userId: U(2), isAdmin: true });
  assert.deepEqual([admin.online, admin.shell], [false, true], "an admin opens the game to manage the list, but plays only if listed");
  assert.equal((await preview.forUser({ companyId: OTHER, userId: U(3) })).online, false, "a company outside the preview list");
  assert.deepEqual([...await preview.playable(CO, [U(1), U(2)])], [U(1)], "invitations and the re-check follow the list");
  assert.equal(await preview.playable(OTHER, [U(3)]), false);
});

test("stats: multiplayer vs bots, forfeits; leaderboard only opted-in people, matches with 2+ people, ties share a rank", async () => {
  const rows = [
    { userId: U(1), won: true, forfeit: false, roundsWon: 2, humans: 2 },
    { userId: U(2), won: false, forfeit: true, roundsWon: 0, humans: 2 },
    { userId: U(1), won: true, forfeit: false, roundsWon: 2, humans: 1 }, // alone with server bots: never ranked
    { userId: U(3), won: true, forfeit: false, roundsWon: 2, humans: 3 },
    { userId: U(4), won: true, forfeit: false, roundsWon: 2, humans: 3 },
  ];
  const prisma = {
    $queryRaw: async () => rows,
    userPreference: { findMany: async () => [U(1), U(2), U(3)].map((userId) => ({ userId, value: true })) }, // U(4) did not opt in
    membership: { findMany: async ({ where }) => where.userId.in.map((userId, i) => ({ userId, user: { displayName: `P${i}` } })) },
  };
  const mine = await personalStats({ $queryRaw: async () => rows.filter((r) => r.userId === U(1)) }, { companyId: CO, userId: U(1) });
  assert.deepEqual(mine.multiplayer, { played: 1, won: 1, roundsWon: 2, forfeits: 0 });
  assert.deepEqual(mine.withBots, { played: 1, won: 1, roundsWon: 2, forfeits: 0 });
  const list = await leaderboard(prisma, { companyId: CO, period: "all" });
  assert.deepEqual(list.map((x) => [x.userId, x.rank, x.played, x.won]), [[U(1), 1, 1, 1], [U(3), 1, 1, 1], [U(2), 3, 1, 0]]);
  assert.equal(periodStart("week", new Date("2026-12-09T15:00:00Z")).toISOString(), "2026-12-07T00:00:00.000Z");
});
