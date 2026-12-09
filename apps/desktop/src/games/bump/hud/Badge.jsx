// Participant identity badge for the HUD: the arena's colour + shape + number (never colour alone).
import { IDENTITY } from "../catalog.js";
import { shapeSvgPath, textOn } from "../render/identity.js";

export default function Badge({ slot, size = 28, dim = false }) {
  const id = IDENTITY[slot % IDENTITY.length];
  return (
    <svg width={size} height={size} viewBox="-13 -13 26 26" aria-hidden className={dim ? "opacity-40" : undefined} style={{ flex: "none" }}>
      <path d={shapeSvgPath(id.shape, 10.5)} fill={id.color} stroke="rgba(8,14,40,0.85)" strokeWidth="1.5" />
      <text x="0" y="0.5" textAnchor="middle" dominantBaseline="middle" fontSize="11" fontWeight="700" fill={textOn(id.color)}>{slot + 1}</text>
    </svg>
  );
}
