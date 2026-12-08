// MirAI's look in Orbit: suit variant, accessory, and how the person's MirAI V2 color carries over. Pure.
// The Orbit character is a different drawing from the V2 orb avatar, so only the color travels between games: the V2
// color picks the nearest suit until the person chooses one in Orbit. V2 hats and glasses are not mapped (their anchors
// belong to the orb; drawing them here would deform them).
export const SUITS = Object.freeze([
  { id: "default", label: "Original", hue: 196, swatch: "#43e4f5" },
  { id: "violet", label: "Nebulosa", hue: 270, swatch: "#a77bff" },
  { id: "mint", label: "Esmeralda", hue: 145, swatch: "#4fe3a5" },
  { id: "gold", label: "Solar", hue: 42, swatch: "#ffc94d" },
]);
// slot "head" is drawn with the head (and in flight); "chest" pins are front-view only (hidden in the side flight pose).
export const ACCESSORIES = Object.freeze([
  { id: "none", label: "Ninguno" },
  { id: "halo", label: "Halo", slot: "head" },
  { id: "antenna", label: "Antena", slot: "head" },
  { id: "star-pin", label: "Insignia estelar", slot: "chest" },
  { id: "orbit-pin", label: "Insignia orbital", slot: "chest" },
  { id: "crystal-pin", label: "Insignia de cristal", slot: "chest" },
  { id: "signal-pin", label: "Insignia de señal", slot: "chest" },
]);

export function hexHue(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.12) return null; // greys (slate) have no meaningful hue
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// Nearest suit to a V2 MirAI color (hex); no color or a grey -> the original suit.
export function suitForColor(hex) {
  const h = hexHue(hex);
  if (h == null) return "default";
  return SUITS.reduce((best, s) => (hueDist(h, s.hue) < hueDist(h, best.hue) ? s : best)).id;
}

// Stored Orbit prefs win; otherwise the suit follows the V2 color. -> { suit, accessory, followsMirai }
export function resolveLook(prefs = {}, miraiColor = null) {
  const suit = SUITS.some((s) => s.id === prefs.suit) ? prefs.suit : null;
  const accessory = ACCESSORIES.some((a) => a.id === prefs.accessory) ? prefs.accessory : "none";
  return { suit: suit ?? suitForColor(miraiColor), accessory, followsMirai: !suit };
}

function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

// The suit's cyan accents and the jet flame in the flight pose (320 px space): hue 150-212, away from the head (visor eyes
// and ear ring keep their cyan, as in the front rig). The whole flame follows the suit: a half-recolored flame showed bands.
export const FLIGHT_HEAD = Object.freeze({ cx: 228, cy: 112, rx: 96, ry: 64 });
export function recolorPixels(data, width, hue, { range = [150, 212], minSat = 0.3, exclude = FLIGHT_HEAD } = {}) {
  let changed = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) continue;
    const [h, s, v] = rgbToHsv(data[i], data[i + 1], data[i + 2]);
    if (s < minSat || h < range[0] || h > range[1]) continue;
    const px = (i / 4) % width, py = Math.floor(i / 4 / width);
    if (exclude && ((px - exclude.cx) / exclude.rx) ** 2 + ((py - exclude.cy) / exclude.ry) ** 2 < 1) continue;
    const [r, g, b] = hsvToRgb(hue, s, v);
    data[i] = Math.round(r); data[i + 1] = Math.round(g); data[i + 2] = Math.round(b);
    changed += 1;
  }
  return changed;
}
