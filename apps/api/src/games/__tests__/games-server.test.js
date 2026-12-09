import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { createGamesServer } from "../index.js";
import { createTicketIssuer } from "../core/tickets.js";
import { createBumpSession } from "../bump/session.js";
import { GAMES_LIMITS } from "../core/limits.js";
import { authMessage, inputMessage } from "../../../../shared/games/bump/net/protocol.js";
import { createWireState } from "../../../../shared/games/bump/net/codec.js";

const ORIGIN = "http://app.test";
const A = "company-a", B = "company-b";
const saved = [];
const games = createGamesServer({
  allowedOrigins: [ORIGIN], requireTls: false,
  limits: { ...GAMES_LIMITS, authTimeoutMs: 300 },
  roomTimes: { graceMs: 400, lobbyDropMs: 400, lobbyIdleMs: 60_000, endedKeepMs: 60_000, matchCapMs: 600_000 },
  matchOptions: { countdownTicks: 0, roundEndTicks: 10, collapseTicks: 60 },
  saveResult: async (r) => { saved.push(r); return `key-${saved.length}`; },
});
const server = http.createServer((_, res) => res.end());
games.attach(server);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const URL_WS = `ws://127.0.0.1:${server.address().port}/games/ws`;
after(() => { games.close(); server.close(); });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Minimal client: collects messages, keeps the wire state from key/d.
function client({ origin = ORIGIN } = {}) {
  const ws = new WebSocket(URL_WS, { headers: origin ? { Origin: origin } : {} });
  const c = { ws, msgs: [], wire: null, closed: null, events: [] };
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    c.msgs.push(m);
    if (m.t === "key") { c.wire = createWireState(m.s); c.events.push(...m.e); }
    if (m.t === "d" && c.wire) { c.wire.apply(m); c.events.push(...m.e); }
  });
  ws.on("close", (code) => { c.closed = code; });
  ws.on("error", (e) => { c.error = e; });
  c.open = () => new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); ws.once("unexpected-response", (_, r) => rej(Object.assign(new Error("http"), { status: r.statusCode }))); });
  c.send = (o) => ws.send(typeof o === "string" ? o : JSON.stringify(o));
  c.until = async (pred, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = c.msgs.find(pred); if (m) return m; await wait(10); } throw new Error("timeout waiting for message"); };
  c.lastRoom = () => [...c.msgs].reverse().find((m) => m.t === "room");
  c.closedWith = async (ms = 3000) => { const t = Date.now(); while (c.closed === null && Date.now() - t < ms) await wait(10); return c.closed; };
  return c;
}

async function joined(code, userId, companyId = A) {
  const { ticket } = games.issueTicket({ code, userId, companyId, name: userId });
  const c = client();
  await c.open();
  c.send(authMessage(ticket));
  await c.until((m) => m.t === "welcome");
  return c;
}

test("upgrade: wrong or missing origin is refused before the socket opens", async () => {
  for (const origin of ["http://evil.test", null]) {
    const c = client({ origin });
    await assert.rejects(c.open(), (e) => e.status === 403);
  }
});

test("tickets: forged, reused, expired and cross-company tickets never join", async () => {
  const { code } = games.createRoom({ companyId: A, userId: "u-host-1" });
  assert.deepEqual(games.issueTicket({ code, userId: "x", companyId: B, name: "x" }), { error: "not_found" }, "other company cannot see the room");
  const { ticket } = games.issueTicket({ code, userId: "u-host-1", companyId: A, name: "h" });
  const forged = ticket.slice(0, -3) + (ticket.endsWith("A") ? "BBB" : "AAA");
  const c1 = client(); await c1.open(); c1.send(authMessage(forged));
  assert.equal(await c1.closedWith(), 4401);
  const c2 = client(); await c2.open(); c2.send(authMessage(ticket));
  await c2.until((m) => m.t === "welcome");
  const c3 = client(); await c3.open(); c3.send(authMessage(ticket));
  assert.equal(await c3.closedWith(), 4401, "single use");
  const old = createTicketIssuer({ ttlMs: -1 });
  assert.equal(old.consume(old.issue({ userId: "u", companyId: A, room: code })), null, "expired");
  const c4 = client(); await c4.open();
  assert.equal(await c4.closedWith(), 4408, "no auth in time");
  c2.ws.close();
});

test("abuse: floods, oversized frames, binary and junk close the socket", async () => {
  const { code } = games.createRoom({ companyId: A, userId: "u-host-2" });
  const flood = await joined(code, "u-host-2");
  for (let i = 0; i < 200; i++) flood.send({ t: "ping", c: i });
  assert.equal(await flood.closedWith(), 4008);
  const big = await joined(code, "u-big");
  big.send("x".repeat(5000));
  assert.equal(await big.closedWith(), 1009);
  const junk = await joined(code, "u-junk");
  for (let i = 0; i < 12; i++) junk.send({ t: "state", x: 99, y: 99, winner: true });
  assert.equal(await junk.closedWith(), 4008);
});

test("full match: two people + bots, same result on both clients, stored once, room released", async () => {
  const { code } = games.createRoom({ companyId: A, userId: "u-p1" });
  const p1 = await joined(code, "u-p1");
  const p2 = await joined(code, "u-p2");
  p1.send({ t: "bots", count: 2, level: "hard", rounds: 1 });
  p1.send({ t: "pick", characterId: "mint" });
  p2.send({ t: "pick", characterId: "mint" });
  p1.send({ t: "ready", on: true }); p2.send({ t: "ready", on: true });
  p2.send({ t: "start" }); // not the host: ignored
  await wait(50);
  assert.equal(p1.lastRoom().phase, "lobby");
  p1.send({ t: "start" });
  await p1.until((m) => m.t === "room" && m.phase === "playing");
  const room = games.rooms.get(code);
  room.handler.session.stop(); // drive the clock by hand
  let seq = 0;
  for (let i = 0; i < 4000 && !room.handler.session.ended; i++) {
    if (i % 2 === 0) { const s = ++seq; p1.send(inputMessage(2 * s - 1, [{ mx: 90, my: 20, buttons: 0 }, { mx: 90, my: 20, buttons: i % 60 ? 0 : 1 }])); }
    room.handler.session.runTicks(3);
    if (i % 20 === 0) await wait(1);
  }
  assert.ok(room.handler.session.ended, "match ended");
  const r1 = await p1.until((m) => m.t === "room" && m.phase === "ended" && m.result);
  const r2 = await p2.until((m) => m.t === "room" && m.phase === "ended" && m.result);
  assert.deepEqual(r1.result, r2.result);
  assert.equal(r1.result.matchKey, "key-" + saved.length);
  const row = saved.at(-1);
  assert.equal(row.companyId, A);
  assert.equal(row.participants.length, 4);
  assert.deepEqual(row.participants.map((p) => p.userId), ["u-p1", "u-p2", null, null]);
  assert.match(row.inputHash, /^[0-9a-f]{8}$/);
  assert.deepEqual(p1.wire.state.players.map((p) => [p.x, p.y]), p2.wire.state.players.map((p) => [p.x, p.y]), "both clients hold the same server state");
  assert.ok(p1.events.some((e) => e.type === "matchEnd"));
  // F05: only the host moves the room back; a guest marks "ready for the rematch", which carries over.
  p2.send({ t: "rematch" });
  p2.send({ t: "ready", on: true });
  await p1.until((m) => m.t === "room" && m.phase === "ended" && m.members.find((x) => x.userId === "u-p2")?.ready);
  assert.equal(p1.lastRoom().phase, "ended", "a guest cannot pull the room back to the lobby");
  p1.send({ t: "rematch" });
  const mark = p2.msgs.length;
  const back = await p2.until((m) => m.t === "room" && m.phase === "lobby" && p2.msgs.indexOf(m) >= mark);
  assert.deepEqual(back.members.map((x) => [x.userId, x.ready]), [["u-p1", false], ["u-p2", true]]);
  p1.send({ t: "leave" }); p2.send({ t: "leave" });
  await p2.closedWith();
  await wait(50);
  assert.equal(games.rooms.get(code), null, "room released when everyone left");
});

test("disconnect: inert body, reconnect inside the grace resumes the slot; outside it forfeits", async () => {
  const { code } = games.createRoom({ companyId: A, userId: "u-g1" });
  const g1 = await joined(code, "u-g1");
  const g2 = await joined(code, "u-g2");
  const g3 = await joined(code, "u-g3");
  g1.send({ t: "bots", count: 0, level: "easy", rounds: 3 });
  for (const c of [g1, g2, g3]) c.send({ t: "ready", on: true });
  await wait(50);
  g1.send({ t: "start" });
  await g1.until((m) => m.t === "room" && m.phase === "playing");
  const session = games.rooms.get(code).handler.session;
  session.stop();
  session.runTicks(30);
  g2.ws.terminate(); g3.ws.terminate();
  await wait(100);
  const back = await joined(code, "u-g2");
  const welcome = back.msgs.find((m) => m.t === "welcome");
  assert.equal(welcome.you.slot, 1);
  session.runTicks(3);
  await back.until((m) => m.t === "key");
  await wait(600); // g3's grace expires
  session.runTicks(3);
  await wait(50);
  assert.ok(session.st.mode.forfeit?.[2], "g3 forfeited");
  assert.ok(!session.st.mode.forfeit?.[1], "g2 kept its slot");
  assert.equal(games.issueTicket({ code, userId: "u-g3", companyId: A, name: "g3" }).error, "in_progress");
  assert.equal(games.issueTicket({ code, userId: "u-new", companyId: A, name: "n" }).error, "in_progress");
  games.closeCompany(A);
  assert.equal(await g1.closedWith(), 4423, "company switch closes live rooms");
});

test("session: a slow socket skips deltas and resyncs with a keyframe", () => {
  const sent = [];
  const slow = { needsKey: true, ok: true, send(t) { if (!this.ok) return false; sent.push(JSON.parse(t).t); return true; } };
  const s = createBumpSession({ seed: 3, participants: [{ characterId: "berry", name: "a", userId: "a", bot: null }, { characterId: "mint", name: "b", userId: null, bot: "easy" }], roundsToWin: 1, recipients: () => [slow] });
  s.runTicks(9);
  slow.ok = false; s.runTicks(6);
  slow.ok = true; s.runTicks(6);
  assert.deepEqual(sent, ["key", "d", "d", "key", "d"]);
  s.input(0, [{ seq: 5, mx: 999, my: 0, buttons: 0 }]); // frames reach the sim only through normalizeInput
  s.runTicks(1);
  assert.ok(Math.abs(s.st.players[0].input.mx) <= 127);
  s.stop();
});
