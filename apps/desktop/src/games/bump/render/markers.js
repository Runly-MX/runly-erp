// A5 player markers (brand/markers.svg, A06 Premium UI Collection): eight jelly symbols, body in currentColor, a white
// centre for the number the game writes itself. The sprite is fetched once per match and each (shape, colour, local)
// symbol is rasterised once into a small canvas, then drawn scaled: no SVG work per frame. Slot colours and shapes stay
// those of catalog.js IDENTITY; until a raster is ready (or if the file fails) the renderer keeps its canvas shapes.

const RASTER = 128;
// The sprite's 64-unit viewBox padded by 6 units, so the local player's white halo fits.
export const MARKER_VIEW = { pad: 6, size: 76 };
// Fraction of the drawn box that is the white centre (24 units of 64), and the box per unit of the old shape radius.
export const MARKER_CENTRE = 24 / MARKER_VIEW.size;

// -> { defs, symbols: { shape: { inner, outer } } } from the sprite text, or null. Shapes are the ids without "marker-".
export function parseMarkers(text) {
  if (typeof text !== "string" || !text.includes("<symbol")) return null;
  const defs = text.match(/<defs>([\s\S]*?)<\/defs>/)?.[1] ?? "";
  const symbols = {};
  for (const m of text.matchAll(/<symbol id="marker-([a-z]+)"[^>]*>([\s\S]*?)<\/symbol>/g)) {
    const outer = m[2].match(/<path d="([^"]+)"/)?.[1];
    if (outer) symbols[m[1]] = { inner: m[2], outer };
  }
  return Object.keys(symbols).length ? { defs, symbols } : null;
}

// Standalone SVG of one symbol in a colour; `mine` adds the white halo of the local player behind it.
export function markerSvg(parsed, shape, color, mine = false) {
  const s = parsed?.symbols[shape];
  if (!s || !/^#[0-9a-fA-F]{3,8}$/.test(color)) return null;
  const { pad, size } = MARKER_VIEW;
  const halo = mine ? `<path d="${s.outer}" fill="#fff" stroke="#fff" stroke-width="9" stroke-linejoin="round"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${size} ${size}" width="${RASTER}" height="${RASTER}"><defs>${parsed.defs}</defs>${halo}<g color="${color}">${s.inner}</g></svg>`;
}

export function createMarkerSprites() {
  let parsed = null, loading = null, gen = 0;
  const rasters = new Map(); // key -> canvas | null while rasterising

  function raster(key, svg) {
    rasters.set(key, null);
    const g = gen, img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (g !== gen) return;
      const c = document.createElement("canvas"); c.width = RASTER; c.height = RASTER;
      c.getContext("2d").drawImage(img, 0, 0, RASTER, RASTER);
      rasters.set(key, c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); };
    img.src = url;
  }

  return {
    load(url) {
      if (!url || loading) return loading;
      const g = gen;
      loading = fetch(url).then((r) => (r.ok ? r.text() : null)).then((t) => { if (g === gen) parsed = parseMarkers(t); }).catch(() => {});
      return loading;
    },
    // Canvas for this symbol, or null (not loaded yet, rasterising, or unknown shape: the caller draws its fallback).
    get(shape, color, mine) {
      if (!parsed) return null;
      const key = `${shape}|${color}|${mine ? 1 : 0}`;
      if (rasters.has(key)) return rasters.get(key);
      const svg = markerSvg(parsed, shape, color, mine);
      if (svg) raster(key, svg); else rasters.set(key, null);
      return null;
    },
    ready: () => !!parsed,
    release() { gen++; for (const c of rasters.values()) if (c) { c.width = 0; c.height = 0; } rasters.clear(); parsed = null; loading = null; },
  };
}
