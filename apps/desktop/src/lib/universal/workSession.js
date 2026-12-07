// One work session per browser tab: it keys the temporary files of the Home (text recognition) so another tab, login or
// company never sees them. Not a credential: the server also checks company and person on every request.
// It survives a reload of the same tab (sessionStorage) while its recognitions are still valid (server TTL), so a
// conversation can reach them again; it is bound to the signed-in person and never outlives logout or a user switch.
const KEY = "runly.workSession";
const SHAPE = /^ws-[0-9a-f]{32}$/;
let id = null;
let owner = null;

function store() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}
function load() {
  try {
    const saved = JSON.parse(store()?.getItem(KEY) ?? "null");
    return saved && SHAPE.test(saved.id) && typeof saved.owner === "string" ? saved : null;
  } catch { return null; }
}
function save() {
  try { if (id && owner) store()?.setItem(KEY, JSON.stringify({ id, owner })); } catch { /* private mode: memory only */ }
}
function fresh() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `ws-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// The signed-in person the work session belongs to (null after logout).
export const workSessionOwner = () => owner;

export function workSessionId() {
  if (!id) id = fresh();
  return id;
}

// Called on every identity change (page load included): the same person in the same tab gets their session back;
// anybody else, or nobody, starts clean.
export function bindWorkSession(authUserId) {
  if (!authUserId) return resetWorkSession();
  if (owner === authUserId && id) return undefined;
  const saved = load();
  id = saved?.owner === authUserId ? saved.id : fresh();
  owner = authUserId;
  save();
  return undefined;
}

// Logout and identity changes start a new work session: nothing recognized before can be addressed again.
export function resetWorkSession() {
  id = null;
  owner = null;
  try { store()?.removeItem(KEY); } catch { /* nothing stored */ }
}
