// F06-B: deterministic races of the games socket client. A scripted socket and mocked timers replace the network, so each
// ordering that can happen in a browser is played exactly. Invariants after every scenario: nothing is sent on a socket
// that is not open, at most one socket is live, no timer survives dispose or a final close, and a disposed or
// superseded socket can never change the state.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createBumpConnection } from "../online/connection.js";
import { createOnlineSession } from "../online/onlineSession.js";

function harness({ ticket = async () => ({ ticket: "t".repeat(24), wsPath: "/games/ws" }) } = {}) {
  const sockets = [], illegal = [], statuses = [], messages = [];
  let clock = 0;
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(text) { if (this.readyState !== 1) illegal.push(text); else this.sent.push(JSON.parse(text)); }
    close(code = 1000) { if (this.readyState >= 2) return; this.readyState = 2; this.closedWith = code; }
    // Network side
    serverOpen() { this.readyState = 1; this.onopen?.(); }
    serverSay(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
    serverClose(code) { this.readyState = 3; this.onclose?.({ code }); }
    finishClose() { this.readyState = 3; this.onclose?.({ code: this.closedWith ?? 1006 }); }
  }
  const conn = createBumpConnection({ getTicket: ticket, socketUrl: (p) => `ws://x${p}`, WebSocketImpl: FakeSocket, onMessage: (m) => messages.push(m), onStatus: (s) => statuses.push(s), now: () => clock });
  const live = () => sockets.filter((s) => s.readyState < 2);
  const advance = async (ms) => { clock += ms; mock.timers.tick(ms); await flush(); };
  return { conn, sockets, illegal, statuses, messages, live, advance, last: () => sockets[sockets.length - 1] };
}
const flush = () => new Promise((r) => setImmediate(r));
const welcome = { t: "welcome", you: { userId: "u", lastSeq: -1 } };

test.beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval"] }));
test.afterEach(() => mock.timers.reset());

test("open is dispatched after the socket already started closing: no auth on a closing socket", async () => {
  const h = harness();
  h.conn.start(); await flush();
  const s = h.last();
  s.readyState = 2; s.onopen(); // the browser queued open, then the page or the network closed it
  assert.deepEqual(h.illegal, []);
  assert.equal(s.sent.length, 0);
  h.conn.dispose();
});

test("closed before login: retries with a fresh ticket; closed during login (4401): retries; open stays single", async () => {
  let tickets = 0;
  const h = harness({ ticket: async () => ({ ticket: `ticket-${++tickets}-`.padEnd(24, "x"), wsPath: "/games/ws" }) });
  h.conn.start(); await flush();
  h.last().serverClose(1006); // before open
  await h.advance(300);
  assert.equal(h.sockets.length, 2);
  h.last().serverOpen();
  assert.equal(h.last().sent[0].t, "auth");
  h.last().serverClose(4401); // ticket rejected during authentication
  await h.advance(800);
  assert.equal(h.sockets.length, 3);
  assert.equal(tickets, 3, "every attempt asks for a new single-use ticket");
  h.last().serverOpen(); h.last().serverSay(welcome);
  assert.equal(h.conn.status, "open");
  assert.equal(h.live().length, 1);
  assert.deepEqual(h.illegal, []);
  h.conn.dispose();
});

test("a superseded socket cannot change the state (late welcome, late close)", async () => {
  const h = harness();
  h.conn.start(); await flush();
  const old = h.last(); old.serverOpen(); old.serverSay(welcome);
  h.conn.drop(); // network drop: the client closes it, the close event is still on its way
  old.finishClose();
  await h.advance(300);
  const fresh = h.last(); assert.notEqual(fresh, old);
  const before = h.messages.length;
  old.onmessage?.({ data: JSON.stringify(welcome) }); // a straggler from the dead socket
  assert.equal(h.messages.length, before, "messages of a replaced socket are ignored");
  assert.equal(h.conn.status, "reconnecting");
  old.onclose?.({ code: 1006 });
  assert.equal(h.sockets.length, 2, "a late close of a replaced socket does not reconnect again");
  h.conn.dispose();
});

test("dispose while the ticket request is pending: no socket, no timers, no status after", async () => {
  let resolve;
  const h = harness({ ticket: () => new Promise((r) => { resolve = r; }) });
  h.conn.start();
  h.conn.dispose();
  resolve({ ticket: "t".repeat(24), wsPath: "/games/ws" }); await flush();
  assert.equal(h.sockets.length, 0);
  const n = h.statuses.length;
  await h.advance(60_000);
  assert.equal(h.statuses.length, n, "no ghost reconnection or ping after dispose");
});

test("dispose while connecting, and messages of the disposed socket are ignored", async () => {
  const h = harness();
  h.conn.start(); await flush();
  const s = h.last();
  h.conn.dispose();
  assert.equal(s.closedWith, 1000);
  s.readyState = 1; s.onopen?.(); s.onmessage?.({ data: JSON.stringify(welcome) });
  assert.notEqual(h.conn.status, "open");
  assert.deepEqual(h.illegal, []);
  await h.advance(60_000);
  assert.equal(h.sockets.length, 1);
});

test("repeated open and close of rooms leaves nothing behind", async () => {
  for (let i = 0; i < 50; i++) {
    const h = harness();
    h.conn.start(); await flush();
    if (i % 2) { h.last().serverOpen(); h.last().serverSay(welcome); }
    if (i % 3 === 0) h.conn.leave(); else h.conn.dispose();
    await h.advance(30_000);
    assert.equal(h.live().length, 0, `round ${i}`);
    assert.equal(h.sockets.length, 1, `round ${i}: no reconnection after leaving`);
    assert.deepEqual(h.illegal, []);
  }
});

test("consecutive reconnections back off and give up after the 25 s window; then everything stops", async () => {
  const h = harness();
  h.conn.start(); await flush();
  for (let i = 0; i < 40 && h.conn.status !== "closed"; i++) { h.last().serverClose(1006); await h.advance(5000); }
  assert.equal(h.conn.status, "closed");
  const n = h.sockets.length;
  await h.advance(120_000);
  assert.equal(h.sockets.length, n, "no reconnection after giving up");
  assert.equal(h.statuses.at(-1), "closed");
});

test("revoked access: 4403 is final, and a ticket refusal while reconnecting is final too", async () => {
  const a = harness();
  a.conn.start(); await flush();
  a.last().serverOpen(); a.last().serverSay(welcome);
  a.last().serverClose(4403);
  assert.equal(a.conn.status, "closed");
  assert.match(a.conn.reason, /acceso/);
  await a.advance(60_000);
  assert.equal(a.sockets.length, 1);

  let calls = 0;
  const b = harness({ ticket: async () => { if (++calls > 1) throw Object.assign(new Error("Ya no tienes acceso."), { status: 403 }); return { ticket: "t".repeat(24), wsPath: "/games/ws" }; } });
  b.conn.start(); await flush();
  b.last().serverOpen(); b.last().serverSay(welcome);
  b.last().serverClose(1006); // network drop, then access was revoked meanwhile
  await b.advance(300);
  assert.equal(b.conn.status, "closed");
  assert.equal(b.sockets.length, 1);
});

test("suspend and resume: a socket silent for more than 6 s is replaced once; frames are never sent while not open", async () => {
  const h = harness();
  h.conn.start(); await flush();
  h.last().serverOpen(); h.last().serverSay(welcome);
  const first = h.last();
  await h.advance(8000); // the tab was suspended: no message arrived
  assert.equal(first.readyState, 2, "the silent socket is closed by the client");
  assert.equal(h.conn.status, "reconnecting");
  assert.equal(h.conn.sendText("{\"t\":\"i\"}"), false);
  await h.advance(300);
  assert.equal(h.sockets.length, 2);
  first.finishClose(); // its close event arrives late
  await h.advance(5000);
  assert.equal(h.sockets.length, 2, "the late close of the silent socket does not start another attempt");
  h.conn.dispose();
  assert.deepEqual(h.illegal, []);
});

test("session: dispose clears listeners; input stops while the link is down", async () => {
  const h = { sockets: [] };
  class S { constructor() { this.readyState = 0; h.sockets.push(this); } send() {} close() { this.readyState = 2; } }
  const session = createOnlineSession({ connect: (onMessage, onStatus) => createBumpConnection({ getTicket: async () => ({ ticket: "t".repeat(24), wsPath: "/w" }), socketUrl: (p) => p, WebSocketImpl: S, onMessage, onStatus, now: () => 0 }) });
  let calls = 0;
  session.subscribe(() => { calls++; });
  await flush();
  assert.deepEqual(session.tick({ mx: 1, my: 0, buttons: 0 }), [], "no frames before the room is playing");
  session.dispose();
  const n = calls;
  h.sockets[0].onclose?.({ code: 1006 });
  await flush();
  assert.equal(calls, n, "no view updates after dispose");
});
