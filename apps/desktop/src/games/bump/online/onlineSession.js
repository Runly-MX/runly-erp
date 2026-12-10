// One online Bump room on the client (F04 spec §5): server messages in, own input frames out, and the object the game loop
// reads (same fields as an offline run: prev, fixed, view, realMs, worldMs). The match state comes only from the server:
// keyframe + deltas into the wire state, prediction of the own body on top, remote bodies interpolated. No pause online.
import { createSync } from "../../../../../shared/games/bump/net/sync.js";
import { createWireState } from "../../../../../shared/games/bump/net/codec.js";
import { inputMessage } from "../../../../../shared/games/bump/net/protocol.js";
import { DT } from "../../../../../shared/games/bump/constants.js";
import { createFixedStep } from "../../shared/fixedStep.js";

const FRAMES_PER_MESSAGE = 2; // 30 messages per second

// connect(onMessage, onStatus) -> connection (createBumpConnection).
export function createOnlineSession({ connect, now = () => performance.now() }) {
  const listeners = new Set();
  let view = { status: "connecting", reason: null, room: null, me: null };
  let wire = null, sync = null, seq = 0, outbox = [], events = [], hidden = false, lastPhase = null, composed = null;

  const emit = (patch) => { view = { ...view, ...patch }; for (const fn of listeners) fn(view); };
  const mySlot = () => (view.room?.members.find((m) => m.userId === view.me?.userId)?.slot ?? null);

  function onMessage(msg) {
    switch (msg.t) {
      case "welcome":
        seq = Math.max(seq, msg.you.lastSeq ?? -1);
        outbox = []; sync?.reset();
        emit({ me: msg.you });
        break;
      case "room":
        if ((msg.phase === "playing" && lastPhase !== "playing") || msg.phase === "lobby") { wire = null; sync = null; composed = null; }
        lastPhase = msg.phase;
        emit({ room: msg });
        if (msg.phase === "playing" && (!sync || sync.slot !== mySlot())) { sync = createSync({ slot: mySlot() }); if (wire) sync.onServer(wire.state, now()); }
        break;
      case "key":
        wire = createWireState(msg.s);
        sync ??= createSync({ slot: mySlot() });
        sync.onServer(wire.state, now());
        for (const e of msg.e) events.push({ ...e, k: wire.state.mode?.tick }); // k: tick, for effect/sound dedupe
        break;
      case "d":
        if (!wire || !sync) return;
        wire.apply(msg);
        sync.onServer(wire.state, now());
        for (const e of msg.e) events.push({ ...e, k: msg.k });
        break;
      case "notice": // the server refused a start (maintenance, overload)
        emit({ notice: msg.code, noticeAt: now() });
        break;
      default:
        break;
    }
  }

  const conn = connect(onMessage, (status, reason) => {
    if (status === "open") { sync?.reset(); outbox = []; }
    emit({ status, reason });
  });

  const run = {
    online: true, conn,
    prev: new Map(), fixed: createFixedStep({ dt: DT, maxFrame: 0.25, maxSteps: 16 }),
    view: { hits: new Map(), impulses: [] }, realMs: 0, worldMs: 0,
    get st() { return composed; },
    get server() { return wire?.state ?? null; },
    get sync() { return sync; },
    get slot() { return mySlot(); },
    // One local 60 Hz tick with the person's frame: predict and queue it for the server.
    tick(frame) {
      const slot = mySlot();
      if (!sync || slot === null || hidden || view.status !== "open" || view.room?.phase !== "playing" || !sync.world) return [];
      const f = { seq: ++seq, mx: frame.mx, my: frame.my, buttons: frame.buttons };
      sync.localTick(f);
      outbox.push(f);
      if (outbox.length >= FRAMES_PER_MESSAGE) { conn.sendText(inputMessage(outbox[0].seq, outbox)); outbox = []; }
      return [];
    },
    // Server events since the last call (sounds, hit flashes, round banners).
    drain() { const e = events; events = []; return e; },
    compose(nowMs) { composed = sync?.compose(nowMs) ?? composed; return composed; },
    // Focus lost: nothing is sent, the server makes the body inert. Back: start again from the newest server state.
    setHidden(h) { hidden = h; if (!h) { sync?.reset(); outbox = []; } },
    send: (obj) => conn.send(obj),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get state() { return view; },
    leave() { conn.leave(); },
    dispose() { conn.dispose(); listeners.clear(); },
  };
  conn.start();
  return run;
}
