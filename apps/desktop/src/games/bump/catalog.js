// Runly Bump art catalogs, versioned. Paths are by convention inside assets/games/bump/; crop rectangles always come from
// the manifests by region name, so Art Pack RC2 (new atlases + manifests, same names) needs no code change. The sim never
// imports this file: characters are cosmetic.
export const CATALOG_VERSION = Object.freeze({ characters: 1, arenas: 1 });

export const CHARACTERS = Object.freeze([
  { id: "splash", name: "Splash", status: "available" },
  { id: "berry", name: "Berry", status: "available" },
  { id: "mint", name: "Mint", status: "available" },
  { id: "grape", name: "Grape", status: "available" },
  { id: "sunny", name: "Sunny", status: "available" },
]);
export const characterById = (id) => CHARACTERS.find((c) => c.id === id) ?? null;

export const QUALITIES = Object.freeze({
  standard: { label: "Estándar", size: 256, dprCap: 2, sky: "sky-1600.webp" },
  light: { label: "Ligera", size: 128, dprCap: 1.25, sky: "sky-840.webp" },
});

// A2/A2b menu backdrop for a viewport of w x h CSS px -> { orientation, tier }. Low tier sizes (inventory A2): landscape
// 1280x720, portrait 720x1560. The high tier ("standard") only when the low one would be upscaled by more than 10 % at
// the quality's capped DPR, so phones on "light" (cap 1.25) stay on the low tier.
const BACKDROP_LOW = { landscape: [1280, 720], portrait: [720, 1560] };
export function backdropChoice(w, h, dpr = 1, quality = "standard") {
  const orientation = w >= h ? "landscape" : "portrait";
  const d = Math.min(dpr || 1, QUALITIES[quality]?.dprCap ?? 1);
  const [lw, lh] = BACKDROP_LOW[orientation];
  return { orientation, tier: Math.max((w * d) / lw, (h * d) / lh) > 1.1 ? "standard" : "light" };
}

export const characterAtlas = (id, quality) => `characters/${id}/${id}-${QUALITIES[quality].size}.webp`;
export const characterManifest = (id, quality) => `characters/${id}/manifest-${QUALITIES[quality].size}.json`;

// From arena-contract.json 1.0.0-rc.1 (render values only; geometry lives in the sim).
export const ARENA_ART = Object.freeze({
  "crystal-islands": {
    version: 1,
    atlas: (q) => `arenas/crystal-islands/arena-${QUALITIES[q].size}.webp`,
    manifest: (q) => `arenas/crystal-islands/manifest-${QUALITIES[q].size}.json`,
    sky: (q) => `arenas/crystal-islands/${QUALITIES[q].sky}`,
    projection: { yCompression: 0.57, center: [0.5, 0.49] },
    tile: { widthWorld: 2.03, anchor: [0.5, 0.34], inner: "tile-hex-cyan", outer: "tile-hex-violet", warning: "tile-hex-pink", crack: "fx-crack-pink", shards: "fx-shards-medium" },
    crystal: { frame: "crystal-center", widthWorld: 1.7, anchor: [0.5, 0.9] },
    characterWidthWorld: 1.25,
  },
});

// Semantic placement per effect kind (region name after "<id>_fx_"). Replaces the body pivot that every RC1 effect region
// carries (F01 D1/D2): ground rings sit on the contact point, splashes and bubbles in front of the body.
export const EFFECT_ANCHORS = Object.freeze({
  shield_ring_horizontal: { anchor: "ground-centre", layer: "ground", width: 1.1 },
  respawn_circle_glow: { anchor: "ground-centre", layer: "ground", width: 1.2 },
  splash_burst_ground_large: { anchor: "ground-centre", layer: "ground", width: 1.4 },
  bump_trail_long: { anchor: "trail-back", layer: "back", width: 1.2 },
  splash_center_small: { anchor: "body-centre", layer: "front", width: 0.8 },
  bubble_rescue_large: { anchor: "body-centre", layer: "front", width: 1.3 },
});
// Art Pack RC2 art-render-policy.json (D6): these poses bake their own splash, so the clip's separate effect is skipped.
// Mirrored here (not imported) so node tests and Vite read the same value; a test pins it to the JSON file.
export const SUPPRESS_SEPARATE_EFFECT = Object.freeze({ grape: ["victory"], sunny: ["victory"] });
export const clipEffect = (characterId, clipName, clip) =>
  (clip?.effect && !SUPPRESS_SEPARATE_EFFECT[characterId]?.includes(clipName) ? clip.effect : null);
export const effectKind = (region) => (region && region.includes("_fx_") ? region.slice(region.indexOf("_fx_") + 4) : null);

// Participant identity (L5): colour + shape + number, never colour alone. Order = slot.
export const IDENTITY = Object.freeze([
  { color: "#f43f5e", shape: "circle" },
  { color: "#3b82f6", shape: "square" },
  { color: "#facc15", shape: "triangle" },
  { color: "#22c55e", shape: "diamond" },
  { color: "#a855f7", shape: "pentagon" },
  { color: "#f97316", shape: "hexagon" },
  { color: "#06b6d4", shape: "star" },
  { color: "#f8fafc", shape: "cross" },
]);
