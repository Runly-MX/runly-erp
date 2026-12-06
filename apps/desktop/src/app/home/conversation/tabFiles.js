// Attached files of this browser tab, by the refId their conversation message carries. The files themselves are never
// stored or sent anywhere: after a reload, another tab or a logout the message remains and asks to attach them again.
const files = new Map();

export function rememberFiles(entries) {
  for (const e of entries) files.set(e.id, e.file);
}
// -> [{ id, file }] in the same order, or null if any of them is gone.
export function filesFor(refIds) {
  const out = refIds.map((id) => (files.has(id) ? { id, file: files.get(id) } : null));
  return out.every(Boolean) ? out : null;
}
export const forgetFiles = () => files.clear();

if (typeof window !== "undefined") window.addEventListener("runly:identity-change", forgetFiles);
