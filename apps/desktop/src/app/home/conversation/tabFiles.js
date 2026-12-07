// Attached files of this browser tab, by the refId their conversation message carries. Files are never sent anywhere
// by attaching them. Home 3 Block C: Excel and CSV originals are also kept in this browser's IndexedDB, bound to the
// tab's work session and its person, for 45 minutes (25 MB at most), so a reload of the same tab can read them again.
// Logout or another person removes them (the identity change also fires on load, so the same person keeps theirs),
// and expired ones are swept on start and every minute while the tab stays open. Never localStorage, never the server.
// Every attached file (sheets or not) also expires in this tab's memory after the same 45 minutes.
// Other files (PDF, images, Word) still have to be attached again after a reload (their recognition has its own
// temporary store).
import { workSessionId, workSessionOwner } from "../../../lib/universal/workSession.js";

const files = new Map();
const DB = "runly-home-files";
const STORE = "files";
export const KEEP_MS = 45 * 60_000;
export const MAX_BYTES = 25 * 1024 * 1024;
const SHEET = /\.(xlsx|xls|csv)$/i;

function open() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function tx(mode, work) {
  const db = await open();
  if (!db) return null;
  try {
    return await new Promise((resolve) => {
      const t = db.transaction(STORE, mode);
      const out = work(t.objectStore(STORE));
      t.oncomplete = () => resolve(out?.result ?? out ?? null);
      t.onerror = () => resolve(null);
      t.onabort = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

const all = () => tx("readonly", (s) => s.getAll());

async function sweep(now = Date.now()) {
  const rows = (await all()) ?? [];
  const expired = rows.filter((r) => r.expiresAt <= now);
  if (expired.length) await tx("readwrite", (s) => expired.forEach((r) => s.delete(r.key)));
  return rows.filter((r) => r.expiresAt > now);
}

// Sheets only, newest first within the size cap; a file that does not fit is simply not kept.
async function persist(entries) {
  const session = workSessionId();
  const sheets = entries.filter((e) => SHEET.test(e.file?.name ?? "") && e.file.size <= MAX_BYTES);
  if (!sheets.length) return;
  const kept = await sweep();
  let used = kept.reduce((n, r) => n + (r.size ?? 0), 0);
  const rows = [];
  for (const e of sheets) {
    if (used + e.file.size > MAX_BYTES) break;
    used += e.file.size;
    rows.push({ key: `${session}:${e.id}`, session, owner: workSessionOwner(), refId: e.id, name: e.file.name, type: e.file.type, lastModified: e.file.lastModified, size: e.file.size, blob: e.file, expiresAt: Date.now() + KEEP_MS });
  }
  if (rows.length) await tx("readwrite", (s) => rows.forEach((r) => s.put(r)));
}

export function rememberFiles(entries) {
  const expiresAt = Date.now() + KEEP_MS;
  for (const e of entries) files.set(e.id, { file: e.file, expiresAt });
  persist(entries).catch(() => {});
}

// -> [{ id, file }] in the same order, or null if any of them is gone.
export function filesFor(refIds, now = Date.now()) {
  forgetExpired(now);
  const out = refIds.map((id) => (files.has(id) ? { id, file: files.get(id).file } : null));
  return out.every(Boolean) ? out : null;
}

function forgetExpired(now = Date.now()) {
  for (const [id, entry] of files) if (entry.expiresAt <= now) files.delete(id);
}

// After a reload of the same tab: the kept sheets of this work session that have not expired. Null if any is missing.
export async function restoreFiles(refIds) {
  const session = workSessionId();
  const rows = await sweep();
  const out = refIds.map((id) => {
    const row = rows.find((r) => r.session === session && r.refId === id);
    if (!row) return null;
    const file = new File([row.blob], row.name, { type: row.type, lastModified: row.lastModified });
    files.set(id, { file, expiresAt: row.expiresAt });
    return { id, file };
  });
  return out.every(Boolean) ? out : null;
}

// Identity change (logout, another person, or a page load): what belongs to anyone but the signed-in person goes.
export const forgetFiles = async () => {
  files.clear();
  const owner = workSessionOwner();
  const rows = (await all()) ?? [];
  const foreign = rows.filter((r) => !owner || r.owner !== owner);
  if (foreign.length) await tx("readwrite", (s) => foreign.forEach((r) => s.delete(r.key)));
};

if (typeof window !== "undefined") {
  window.addEventListener("runly:identity-change", () => { forgetFiles().catch(() => {}); });
  sweep().catch(() => {});
  // An open tab past the 45 minutes: memory and IndexedDB forget the originals without waiting for a reload.
  setInterval(() => { forgetExpired(); sweep().catch(() => {}); }, 60_000);
}
