// Runly Bump Jelly World art slots (F06-P): where the Premium Master Bundle drops its files. Each slot is a set of paths
// under src/assets/games/bump/; a file present at build time is picked up by the globs below, a missing one means the
// consumer keeps its CSS fallback. No placeholder art lives here. The inventory with sizes, formats and budgets for every
// slot is docs/games/RUNLY_BUMP_ART_INVENTORY.md. Imported only by the lazy Bump chunk (the catalog cover has its own
// one-file glob in GamesCatalog.jsx), so nothing here is requested at Runly start.
import { QUALITIES } from "./catalog.js";

const files = import.meta.glob("../../assets/games/bump/{brand,fx}/**/*.{webp,svg}", { eager: true, query: "?no-inline", import: "default" });
// Audio: URL strings only (?no-inline keeps the 1-7 KB cues out of the JS, where both formats would otherwise be inlined);
// audio.js fetches one format, and only with sound on.
const audio = import.meta.glob("../../assets/games/bump/audio/**/*.{ogg,m4a}", { eager: true, query: "?no-inline", import: "default" });
const rel = (p) => p.replace(/^.*assets\/games\/bump\//, "");
const URLS = Object.fromEntries(Object.entries(files).map(([p, url]) => [rel(p), url]));
const AUDIO = Object.fromEntries(Object.entries(audio).map(([p, url]) => [rel(p), url]));

// quality: "standard" | "light" (catalog.js QUALITIES). Paths follow the inventory ids.
const tier = (q) => (QUALITIES[q]?.size === 128 ? "low" : "high");
export const ART_SLOTS = Object.freeze({
  A1: { name: "Portada del catálogo", path: (q) => `brand/catalog-cover-${tier(q)}.webp` },
  A2: { name: "Fondo del menú", path: (q, orientation = "landscape") => `brand/menu-backdrop-${orientation}-${tier(q)}.webp` },
  A2b: { name: "Capa frontal del fondo (paralaje, opcional)", path: (q, orientation = "landscape") => `brand/menu-backdrop-front-${orientation}-${tier(q)}.webp` },
  // Brand Assets Pack V1 RC1 (F06-BI): main emblem (about 1.06:1), compact wordmark (about 1.9:1), game icon. 512 / 256 px.
  L1: { name: "Logotipo principal Jelly World", path: (q) => `brand/logo-main-${tier(q)}.webp` },
  L2: { name: "Logotipo compacto", path: (q) => `brand/logo-compact-${tier(q)}.webp` },
  I1: { name: "Icono del juego", path: (q, px = 64) => `brand/icon-${px >= 160 ? 256 : px >= 80 ? 128 : 64}.webp` },
  A3: { name: "Sombra de contacto", path: (q) => `fx/contact-shadow-${tier(q)}.webp` },
  A4: { name: "Impacto de Bump", path: (q) => `fx/impact-burst-${tier(q)}.webp` },
  A4b: { name: "Brillo de Brace", path: (q) => `fx/brace-shimmer-${tier(q)}.webp` },
  A5: { name: "Marcadores de jugador", path: () => "brand/markers.svg" },
  A6: { name: "Celebración", path: (q) => `fx/celebration-${tier(q)}.webp` },
  A7: { name: "Material Jelly de paneles", path: () => "brand/jelly-texture.webp" },
});

// -> URL of a slot's file for this quality, or null (fallback). Tries the slot's optional raster fallback for vectors.
export function artUrl(id, quality = "standard", ...args) {
  const slot = ART_SLOTS[id];
  if (!slot) return null;
  return URLS[slot.path(quality, ...args)] ?? (slot.fallbackPath ? URLS[slot.fallbackPath(quality)] ?? null : null);
}

// A8 effects (audio/sfx/<cue>) and A09 music (audio/<track>, not delivered yet), each as OGG and M4A. -> URL or null.
export const AUDIO_SLOTS = Object.freeze({ music: ["menu-loop", "lobby-loop", "match-loop"] });
export const audioUrl = (name, format) => AUDIO[`audio/${name}.${format}`] ?? null;

// UI decorations of the pack in use (crown: results winner; sparks: menu accents; island: empty states). Never collision
// geometry or match sprites. -> URL or null.
export const decorUrl = (name) => URLS[`brand/decor-${name}.webp`] ?? null;
// srcset for the 512/256 logo pair, so the browser picks by displayed size and DPR.
export const logoSrcSet = (id) => { const hi = artUrl(id, "standard"), lo = artUrl(id, "light"); return hi && lo ? `${lo} 256w, ${hi} 512w` : undefined; };

export const presentSlots = () => Object.keys(ART_SLOTS).filter((id) => artUrl(id) || artUrl(id, "light"));
