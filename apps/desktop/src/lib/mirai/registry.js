// Modular asset registry for MirAI (Home 2.2 U2). A pack registers entries; the renderers ask the registry what to draw,
// so adding a hat, an expression or a holiday piece never edits the avatar component. Pure: no React, no bundler API.
//
// Entry: { id, kind, pack, label?, slot?, anchor?, order?, legacy?, load?, ...meta }
//   kind: "variant" | "layer" | "mood" | "hat" | "glasses" | "extra" | "holiday" | "effect" | "animation"
//   legacy: true  -> drawn by the existing MiraiAvatar props (no file); a pack entry without `legacy` replaces it.
//   load: () => Promise<string>  -> lazy content (SVG markup or a URL); nothing is fetched until load() is called.
//   value: string  -> content already in memory (the small always-needed body); `peek` returns it synchronously.
export const KINDS = Object.freeze(["variant", "layer", "mood", "hat", "glasses", "extra", "holiday", "effect", "animation", "game"]);

export function createRegistry() {
  const entries = new Map();
  const loads = new Map();
  const resolved = new Map();
  const keyOf = (kind, id) => `${kind}:${id}`;

  function register(entry) {
    if (!entry || typeof entry.id !== "string" || !entry.id) throw new TypeError("asset entry needs an id");
    if (!KINDS.includes(entry.kind)) throw new TypeError(`unknown asset kind "${entry.kind}"`);
    if (typeof entry.pack !== "string" || !entry.pack) throw new TypeError(`asset ${entry.kind}:${entry.id} needs a pack`);
    if (!entry.legacy && typeof entry.load !== "function" && typeof entry.value !== "string") throw new TypeError(`asset ${entry.kind}:${entry.id} needs load(), value or legacy:true`);
    const key = keyOf(entry.kind, entry.id);
    const previous = entries.get(key);
    // A real asset may replace a legacy placeholder; two real assets with the same id are a packaging mistake.
    if (previous && !previous.legacy) throw new Error(`asset ${key} is already registered by pack "${previous.pack}"`);
    entries.set(key, Object.freeze({ ...entry }));
    loads.delete(key);
    resolved.delete(key);
    return () => { if (entries.get(key)?.pack === entry.pack) { entries.delete(key); loads.delete(key); resolved.delete(key); } };
  }

  const registerPack = ({ id, entries: list }) => list.map((e) => register({ ...e, pack: id }));
  const get = (kind, id) => entries.get(keyOf(kind, id)) ?? null;
  const list = (kind, filter = {}) => [...entries.values()].filter((e) => e.kind === kind && Object.entries(filter).every(([k, v]) => e[k] === v))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  // Cached lazy load; a failed load is forgotten so the next call can retry.
  function load(kind, id) {
    const key = keyOf(kind, id);
    const entry = entries.get(key);
    if (!entry || entry.legacy) return Promise.resolve(null);
    if (typeof entry.value === "string") return Promise.resolve(entry.value);
    if (!loads.has(key)) loads.set(key, Promise.resolve().then(entry.load).then((v) => { resolved.set(key, v); return v; }).catch((e) => { loads.delete(key); throw e; }));
    return loads.get(key);
  }

  // Synchronous read of content that is already in memory (null while a lazy asset has not been loaded yet).
  function peek(kind, id) {
    const key = keyOf(kind, id);
    const entry = entries.get(key);
    if (!entry || entry.legacy) return null;
    return typeof entry.value === "string" ? entry.value : resolved.get(key) ?? null;
  }

  return { register, registerPack, get, list, load, peek, has: (kind, id) => entries.has(keyOf(kind, id)), size: () => entries.size };
}

// Which slots are drawn by new assets and which still by the legacy avatar. Unknown ids fall back to nothing, never throw.
export function resolveRenderPlan(registry, { hat = null, glasses = null, extra = null, mood = "idle" } = {}) {
  const slots = { hat, glasses, extra };
  const plan = { legacy: {}, layered: [], mood: registry.has("mood", mood) ? mood : "idle" };
  for (const [slot, id] of Object.entries(slots)) {
    if (!id) continue;
    const entry = registry.get(slot, id);
    if (!entry) continue;
    if (entry.legacy) plan.legacy[slot === "hat" ? "accessory" : slot] = id;
    else plan.layered.push({ slot, id, anchor: entry.anchor ?? null, order: entry.order ?? 0 });
  }
  plan.layered.sort((a, b) => a.order - b.order);
  return plan;
}
