// Nearest Spanish colour name for a hex value (CIE76 distance in Lab).
const PALETTE = [
  ["Blanco", "#ffffff"], ["Negro", "#000000"], ["Gris", "#6b7280"], ["Plata", "#c0c0c0"],
  ["Rojo", "#dc2626"], ["Vino", "#7f1d1d"], ["Naranja", "#f97316"], ["Amarillo", "#facc15"],
  ["Dorado", "#b8962e"], ["Beige", "#e8d9b5"], ["Café", "#78492a"], ["Verde", "#22c55e"],
  ["Verde oscuro", "#14532d"], ["Turquesa", "#14b8a6"], ["Azul claro", "#60a5fa"],
  ["Azul", "#1d4ed8"], ["Azul marino", "#0f1f4d"], ["Morado", "#7c3aed"], ["Rosa", "#ec4899"],
];

function toLab(hex) {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!match) return null;
  const full = match[1].length === 3 ? [...match[1]].map((c) => c + c).join("") : match[1];
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  });
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const PALETTE_LAB = PALETTE.map(([name, hex]) => [name, toLab(hex)]);

export function colorName(hex) {
  const lab = toLab(hex);
  if (!lab) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const [name, ref] of PALETTE_LAB) {
    const distance = Math.hypot(lab[0] - ref[0], lab[1] - ref[1], lab[2] - ref[2]);
    if (distance < bestDistance) [best, bestDistance] = [name, distance];
  }
  return best;
}
