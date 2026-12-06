// One work session per browser tab and page load: it keys the temporary files of the Home (text recognition) so another tab,
// login or company never sees them. Not a credential: the server also checks company and person on every request.
let id = null;
export function workSessionId() {
  if (!id) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    id = `ws-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  return id;
}

// Logout and identity changes start a new work session: nothing recognized before can be addressed again.
export function resetWorkSession() {
  id = null;
}
