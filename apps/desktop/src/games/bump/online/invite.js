// Room invitation hand-off: the shell reads /app/home?juego=bump&sala=CODE (MiraiGameHost) before the lazy game loads and
// the address bar is cleaned; the game takes the code once. Tiny on purpose: the shell imports it at startup.
let pending = null;
export const isRoomCodeText = (v) => typeof v === "string" && /^[A-HJ-NP-Z2-9]{8}$/.test(v.toUpperCase());
export function setPendingInvite(code) { pending = isRoomCodeText(code) ? code.toUpperCase() : null; return pending; }
// Peek while rendering (a mount can be discarded and repeated); take only when the game actually joins.
export const peekPendingInvite = () => pending;
export function takePendingInvite() { const c = pending; pending = null; return c; }
