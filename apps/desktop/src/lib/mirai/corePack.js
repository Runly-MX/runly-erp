// "core" art pack (first ChatGPT delivery, mirai-core-production-v1): modular SVG layers, expressions and the 8 rendered
// color variants. Vite-only (import.meta.glob), and lazy: nothing here is fetched until an asset's load() is called.
const raw = (glob) => Object.fromEntries(Object.entries(glob).map(([p, load]) => [p.split("/").pop().replace(/\.(svg|webp|png|wav)$/, ""), load]));

const layerFiles = raw(import.meta.glob("../../assets/mirai/core/vector/*.svg", { query: "?raw", import: "default" }));
const moodFiles = raw(import.meta.glob("../../assets/mirai/core/expressions/*.svg", { query: "?raw", import: "default" }));
const big = raw(import.meta.glob("../../assets/mirai/core/rendered/*-512.webp", { query: "?url", import: "default" }));
const mid = raw(import.meta.glob("../../assets/mirai/core/rendered/*-136.png", { query: "?url", import: "default" }));
const small = raw(import.meta.glob("../../assets/mirai/core/rendered/*-40.png", { query: "?url", import: "default" }));

// Order follows anchors.json layerOrder; the expression sits after the visor and before the spark.
const LAYER_ORDER = { "orbit-back": 10, orb: 20, shine: 30, "orbit-front": 40, visor: 50, spark: 90 };
export const CORE_COLORS = [
  { id: "violet", hex: "#7c3aed" }, { id: "blue", hex: "#2563eb" }, { id: "cyan", hex: "#0891b2" }, { id: "green", hex: "#059669" },
  { id: "amber", hex: "#d97706" }, { id: "rose", hex: "#e11d48" }, { id: "pink", hex: "#db2777" }, { id: "slate", hex: "#475569" },
];
export const colorIdOf = (hex) => CORE_COLORS.find((c) => c.hex === String(hex ?? "").toLowerCase())?.id ?? null;

export const corePack = {
  id: "core",
  entries: [
    ...Object.keys(LAYER_ORDER).map((id) => ({ id, kind: "layer", order: LAYER_ORDER[id], load: layerFiles[id] })),
    ...Object.keys(moodFiles).map((f) => ({ id: f.replace("mood-", ""), kind: "mood", order: 60, load: moodFiles[f] })),
    // Rendered illustrations: a complete picture per brand color, not a layer. `sizes` picks the smallest file that stays sharp.
    ...CORE_COLORS.map((c) => ({ id: c.id, kind: "variant", hex: c.hex, load: big[`mirai-${c.id}-512`], urls: { 40: small[`mirai-${c.id}-40`], 136: mid[`mirai-${c.id}-136`], 512: big[`mirai-${c.id}-512`] } })),
  ],
};
