// The shared MirAI asset registry. The legacy wardrobe is registered first and the v2 art pack right after, so every
// piece the v2 pack ships replaces its legacy placeholder (same id). Other packs load on demand by name.
import { createRegistry } from "./registry.js";
import { legacyPack } from "./legacyPack.js";
import { v2Pack } from "./v2Pack.js";

export const miraiAssets = createRegistry();
miraiAssets.registerPack(legacyPack);
miraiAssets.registerPack(v2Pack);

const PACKS = { core: () => import("./corePack.js").then((m) => m.corePack) };
const pending = new Map();
// Idempotent and safe to call from several components at once.
export function loadArtPack(name) {
  if (!PACKS[name]) return Promise.reject(new Error(`unknown MirAI art pack "${name}"`));
  if (!pending.has(name)) pending.set(name, PACKS[name]().then((p) => miraiAssets.registerPack(p)).catch((e) => { pending.delete(name); throw e; }));
  return pending.get(name);
}
