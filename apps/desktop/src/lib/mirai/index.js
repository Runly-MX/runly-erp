// The shared MirAI asset registry. The legacy wardrobe is always present; art packs are added by name and only when needed
// (the Home never imports corePack: the experimental lab does, on demand).
import { createRegistry } from "./registry.js";
import { legacyPack } from "./legacyPack.js";

export const miraiAssets = createRegistry();
miraiAssets.registerPack(legacyPack);

const PACKS = { core: () => import("./corePack.js").then((m) => m.corePack) };
const pending = new Map();
// Idempotent and safe to call from several components at once.
export function loadArtPack(name) {
  if (!PACKS[name]) return Promise.reject(new Error(`unknown MirAI art pack "${name}"`));
  if (!pending.has(name)) pending.set(name, PACKS[name]().then((p) => miraiAssets.registerPack(p)).catch((e) => { pending.delete(name); throw e; }));
  return pending.get(name);
}
