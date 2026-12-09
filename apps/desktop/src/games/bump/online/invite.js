// Room invitation hand-off. The shell reads /app/home?juego=bump&sala=CODE (MiraiGameHost) before the lazy game loads and
// the address bar is cleaned; the game shows that invitation highlighted and joins only when the person presses "Unirse".
// A link opened while Bump is already on screen reaches the open game through subscribe(). Tiny on purpose: the shell
// imports it at startup.
let pending = null;
const listeners = new Set();
export const isRoomCodeText = (v) => typeof v === "string" && /^[A-HJ-NP-Z2-9]{8}$/.test(v.toUpperCase());
export function setPendingInvite(code) {
  pending = isRoomCodeText(code) ? code.toUpperCase() : null;
  if (pending) listeners.forEach((fn) => fn(pending));
  return pending;
}
// Peek while rendering (a mount can be discarded and repeated); take once the game has shown it.
export const peekPendingInvite = () => pending;
export function takePendingInvite() { const c = pending; pending = null; return c; }
export function subscribePendingInvite(fn) { listeners.add(fn); return () => listeners.delete(fn); }
