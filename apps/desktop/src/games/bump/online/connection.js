// Games socket client for bump-net/1 (F04 spec §4, §7). No React and no DOM besides WebSocket, so the network lab drives the
// same code from node. Each (re)connection asks for a fresh single-use ticket; temporary drops reconnect with backoff for
// up to 25 s (the server holds a match slot 20 s); final closes (room gone, revoked, disabled, replaced) stop for good.
import { authMessage, CLOSE } from "../../../../../shared/games/bump/net/protocol.js";

const FINAL = new Set([CLOSE.forbidden, CLOSE.roomGone, CLOSE.replaced, CLOSE.roomClosed, CLOSE.disabled, CLOSE.abuse, CLOSE.badProtocol, CLOSE.serverFull, 1000]);
export const CLOSE_TEXT = {
  [CLOSE.forbidden]: "Ya no tienes acceso a esta sala.",
  [CLOSE.roomGone]: "La sala ya no existe.",
  [CLOSE.replaced]: "Abriste esta sala en otra ventana.",
  [CLOSE.roomClosed]: "La sala se cerró.",
  [CLOSE.disabled]: "El multijugador se desactivó en tu empresa.",
  [CLOSE.abuse]: "La conexión se cerró por mensajes inválidos.",
  [CLOSE.serverFull]: "La sala está llena.",
  [CLOSE.badProtocol]: "Actualiza Runly para jugar en línea.",
  1000: "Saliste de la sala.",
};
const RETRY_WINDOW_MS = 25_000;
const SILENT_MS = 6000; // no message at all for this long (pongs come every 2 s): the link is dead even if the socket says open
const BACKOFF_MS = [300, 800, 1500, 3000, 5000];

// getTicket() -> { ticket, wsPath } or throws { status, code, message }. onMessage(msg) gets every server message.
export function createBumpConnection({ getTicket, socketUrl, WebSocketImpl = globalThis.WebSocket, socketOptions, onMessage, onStatus, now = () => Date.now() }) {
  let ws = null, status = "idle", reason = null, droppedAt = null, attempt = 0, timer = null, disposed = false, pingTimer = null, lastIn = 0;
  const stats = { connects: 0, reconnects: 0, bytesIn: 0, bytesOut: 0, rtt: null };

  const setStatus = (s, r = null) => { status = s; reason = r; onStatus?.(s, r); };

  async function open() {
    if (disposed) return;
    let t;
    try { t = await getTicket(); } catch (err) {
      if (disposed) return;
      if (err?.status && err.status < 500 && err.status !== 429) return finish(err.message ?? "No se pudo entrar a la sala.");
      return retry();
    }
    if (disposed) return;
    const sock = socketOptions ? new WebSocketImpl(socketUrl(t.wsPath), socketOptions) : new WebSocketImpl(socketUrl(t.wsPath));
    ws = sock;
    // A socket that was replaced, disposed or already closing (its open event was queued before the close) never speaks
    // and is never heard: only the current one can change the state.
    const current = () => ws === sock && !disposed;
    sock.onopen = () => { if (!current() || sock.readyState !== 1) return; const text = authMessage(t.ticket); sock.send(text); stats.bytesOut += text.length; };
    sock.onmessage = (ev) => {
      if (!current()) return;
      const text = typeof ev.data === "string" ? ev.data : String(ev.data);
      stats.bytesIn += text.length; lastIn = now();
      let msg; try { msg = JSON.parse(text); } catch { return; }
      if (msg.t === "welcome") { stats.connects++; attempt = 0; droppedAt = null; setStatus("open"); }
      if (msg.t === "pong") stats.rtt = now() - msg.c;
      onMessage?.(msg);
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      ws = null;
      if (disposed) return;
      if (FINAL.has(ev.code)) return finish(CLOSE_TEXT[ev.code] ?? "La sala se cerró.");
      retry();
    };
    sock.onerror = () => {};
  }

  // Terminal: no more attempts, pings or timers; only dispose() is left to call.
  function finish(why) {
    clearTimeout(timer); clearInterval(pingTimer);
    setStatus("closed", why);
  }

  function retry() {
    if (disposed) return;
    droppedAt ??= now();
    if (now() - droppedAt > RETRY_WINDOW_MS) return finish("Se perdió la conexión con la sala.");
    setStatus(globalThis.navigator?.onLine === false ? "offline" : "reconnecting");
    stats.reconnects++;
    clearTimeout(timer);
    timer = setTimeout(open, BACKOFF_MS[Math.min(attempt++, BACKOFF_MS.length - 1)]);
  }

  function send(obj) {
    if (!ws || ws.readyState !== 1 || status !== "open") return false;
    const text = JSON.stringify(obj);
    ws.send(text); stats.bytesOut += text.length;
    return true;
  }
  function sendText(text) {
    if (!ws || ws.readyState !== 1 || status !== "open") return false;
    ws.send(text); stats.bytesOut += text.length;
    return true;
  }

  function start() {
    setStatus("connecting");
    open();
    pingTimer = setInterval(() => {
      if (status === "open" && ws && now() - lastIn > SILENT_MS) { const s = ws; ws = null; try { s.close(4000, "silent"); } catch { /* gone */ } retry(); return; }
      send({ t: "ping", c: now() });
    }, 2000);
  }

  // Leave on purpose (forfeit during a match) and close.
  function leave() { send({ t: "leave" }); dispose(); }

  function dispose() {
    disposed = true;
    clearTimeout(timer); clearInterval(pingTimer);
    const s = ws; ws = null;
    try { s?.close(1000); } catch { /* already closed */ }
  }

  // Lab hook: drop the socket as a network failure would.
  function drop() { try { ws?.close(4000, "drop"); } catch { /* closed */ } }

  return { start, send, sendText, leave, dispose, drop, stats, get status() { return status; }, get reason() { return reason; } };
}
