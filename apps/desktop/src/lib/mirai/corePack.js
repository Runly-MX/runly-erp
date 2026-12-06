// "core" pack (first delivery, mirai-core-production-v1): only the 8 rendered illustrations are kept; its layers and
// expressions were superseded by the v2 pack. Vite-only, lazy: nothing is fetched until a variant's url is requested.
const raw = (glob) => Object.fromEntries(Object.entries(glob).map(([p, load]) => [p.split("/").pop().replace(/\.(webp|png)$/, ""), load]));
const big = raw(import.meta.glob("../../assets/mirai/core/rendered/*-512.webp", { query: "?url", import: "default" }));
const mid = raw(import.meta.glob("../../assets/mirai/core/rendered/*-136.png", { query: "?url", import: "default" }));
const small = raw(import.meta.glob("../../assets/mirai/core/rendered/*-40.png", { query: "?url", import: "default" }));

export const CORE_COLORS = [
  { id: "violet", hex: "#7c3aed" }, { id: "blue", hex: "#2563eb" }, { id: "cyan", hex: "#0891b2" }, { id: "green", hex: "#059669" },
  { id: "amber", hex: "#d97706" }, { id: "rose", hex: "#e11d48" }, { id: "pink", hex: "#db2777" }, { id: "slate", hex: "#475569" },
];
export const colorIdOf = (hex) => CORE_COLORS.find((c) => c.hex === String(hex ?? "").toLowerCase())?.id ?? null;

export const corePack = {
  id: "core",
  entries: CORE_COLORS.map((c) => ({ id: c.id, kind: "variant", hex: c.hex, load: big[`mirai-${c.id}-512`], urls: { 40: small[`mirai-${c.id}-40`], 136: mid[`mirai-${c.id}-136`], 512: big[`mirai-${c.id}-512`] } })),
};
