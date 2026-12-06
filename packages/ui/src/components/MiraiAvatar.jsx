import { useId } from "react";
import { cn } from "../lib/utils.js";
import "./MiraiAvatar.css";

// MirAI's identity mark: a brand-tinted orb (it follows --brand-primary, so
// every instance's MirAI wears that company's color) with a friendly glass
// visor face, an AI spark and an orbit ring — "an assistant that lives
// inside every module". Pure SVG: crisp at any size, light and dark themes.
// `size` is in px; `animated` adds a slow blink + spark twinkle (disabled
// under prefers-reduced-motion). `state` gives it life: "listening" (the person
// is writing: it looks along and twinkles faster) and "thinking" (analyzing: the
// orbit pulses, the spark spins, the orb breathes). `mood`: "happy" | "love" (smile and
// blush) or "sleepy" (half-closed eyes). `accessory`: "party" | "santa" | "crown" | "tophat" | "cowboy" | "charro" | "grad" | "catrina" | "cupid" | "newyear" hat; `color`: any CSS color overriding the brand tint; `glasses`: "round" | "shades" | "stars" | "mask"; `extra`: "mustache" | "bowtie" | "headphones" | "wings". The Home sets
// --mirai-gx / --mirai-gy (-1..1) on the svg so the eyes follow the cursor. Transform/opacity only.
// The app can install a richer renderer (the v2 art pack lives in apps/desktop); without one this classic drawing is used.
let Renderer = null;
export function setMiraiAvatarRenderer(component) { Renderer = component; }

export function MiraiAvatar({ size = 40, animated = false, state = "idle", mood = "idle", accessory = null, glasses = null, extra = null, color = null, className, style, title = "MirAI", classic = false, ...props }) {
  const uid = useId().replace(/:/g, "");
  if (Renderer && !classic) return <Renderer size={size} animated={animated} state={state} mood={mood} accessory={accessory} glasses={glasses} extra={extra} color={color} className={className} style={style} title={title} {...props} />;
  const orb = `mirai-orb-${uid}`;
  const shine = `mirai-shine-${uid}`;
  const visor = `mirai-visor-${uid}`;
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={title}
      data-state={state}
      data-mood={mood}
      className={cn("shrink-0", (animated || state !== "idle") && "mirai-avatar-animated", className)}
      style={color ? { "--brand-primary": color, ...style } : style}
      {...props}
    >
      <defs>
        <radialGradient id={orb} cx="35%" cy="28%" r="80%">
          <stop offset="0%" style={{ stopColor: "color-mix(in srgb, var(--brand-primary, #7c3aed) 55%, white)" }} />
          <stop offset="55%" style={{ stopColor: "var(--brand-primary, #7c3aed)" }} />
          <stop offset="100%" style={{ stopColor: "color-mix(in srgb, var(--brand-primary, #7c3aed) 70%, black)" }} />
        </radialGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={visor} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.97" />
          <stop offset="100%" stopColor="#eef0f7" stopOpacity="0.92" />
        </linearGradient>
      </defs>

      <g className="mirai-tilt">
      <g className="mirai-body">
      {/* Orbit ring behind the orb */}
      <g className="mirai-orbit">
      <ellipse cx="60" cy="64" rx="56" ry="17" fill="none" stroke="color-mix(in srgb, var(--brand-primary, #7c3aed) 45%, white)" strokeOpacity="0.7" strokeWidth="3" transform="rotate(-16 60 64)" />

      </g>

      {extra === "wings" && (
        <g fill="#fff" stroke="color-mix(in srgb, var(--brand-primary, #7c3aed) 45%, white)" strokeWidth="2" strokeLinejoin="round">
          <path d="M20 58 C8 38 1 50 3 60 C-1 66 4 76 20 72 Z" />
          <path d="M100 58 C112 38 119 50 117 60 C121 66 116 76 100 72 Z" />
        </g>
      )}
      {/* Orb */}
      <circle cx="60" cy="60" r="44" fill={`url(#${orb})`} />
      <ellipse cx="50" cy="34" rx="26" ry="13" fill={`url(#${shine})`} />

      {/* Front arc of the orbit, over the orb */}
      <path className="mirai-orbit" d="M8 79 A56 17 -16 0 0 112 49" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="3" strokeLinecap="round" />

      {/* Glass visor with the face */}
      <rect x="30" y="47" width="60" height="32" rx="16" fill={`url(#${visor})`} />
      <g className="mirai-gaze">
        <g className="mirai-mood">
          <g className="mirai-eyes" fill="#1f2340">
            <rect x="45" y="56" width="7" height="12" rx="3.5" />
            <rect x="68" y="56" width="7" height="12" rx="3.5" />
          </g>
        </g>
        <path className="mirai-mouth" d="M54 72 Q60 76.5 66 72" fill="none" stroke="#1f2340" strokeWidth="2.6" strokeLinecap="round" />
      </g>
      <g className="mirai-blush" fill="#fb7185">
        <ellipse cx="38" cy="72" rx="6" ry="3.5" />
        <ellipse cx="82" cy="72" rx="6" ry="3.5" />
      </g>

      {/* AI spark */}
      <path
        className="mirai-spark"
        d="M93 14 C94.4 21.6 97.4 24.6 105 26 C97.4 27.4 94.4 30.4 93 38 C91.6 30.4 88.6 27.4 81 26 C88.6 24.6 91.6 21.6 93 14 Z"
        fill="#fff"
        stroke="color-mix(in srgb, var(--brand-primary, #7c3aed) 70%, #0b1020)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <circle cx="107" cy="42" r="3" fill="color-mix(in srgb, var(--brand-primary, #7c3aed) 45%, white)" fillOpacity="0.85" />
      {accessory === "party" && (
        <g>
          <path d="M38 30 L56 3 L76 26 Z" fill="#f59e0b" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
          <path d="M46 19 L66 16 M42 25 L72 21" stroke="#fff" strokeWidth="2" strokeOpacity="0.8" />
          <circle cx="56" cy="3.5" r="3.5" fill="#ec4899" />
        </g>
      )}
      {accessory === "cowboy" && (
        <g strokeLinejoin="round">
          <path d="M40 25 C37 8 44 3 51 6 C55 10 65 10 69 6 C76 3 83 8 80 25 Z" fill="#a8703a" stroke="#5b3413" strokeWidth="2" />
          <path d="M40 19 Q60 25 80 19 L80.5 24.5 Q60 30 39.5 24.5 Z" fill="#5b3413" />
          <circle cx="60" cy="24" r="2.6" fill="#fbbf24" stroke="#5b3413" strokeWidth="1" />
          <path d="M16 24 Q22 34 60 31 Q98 34 104 24 Q99 17 90 24 Q60 28 30 24 Q21 17 16 24 Z" fill="#c68a4a" stroke="#5b3413" strokeWidth="2" />
          <path d="M48 8 Q54 12 60 11" fill="none" stroke="#e7b77f" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}
      {accessory === "crown" && (
        <path d="M38 26 L42 6 L51 17 L60 2 L69 17 L78 6 L82 26 Z" fill="#fbbf24" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
      )}
      {accessory === "tophat" && (
        <g>
          <rect x="31" y="22" width="58" height="7" rx="3.5" fill="#1f2340" stroke="#fff" strokeWidth="1.5" />
          <rect x="42" y="2" width="36" height="22" rx="4" fill="#1f2340" stroke="#fff" strokeWidth="1.5" />
          <rect x="42" y="16" width="36" height="5" fill="#dc2626" />
        </g>
      )}
      {accessory === "charro" && (
        <g strokeLinejoin="round">
          <path d="M40 24 C40 8 48 4 60 4 C72 4 80 8 80 24 Z" fill="#1f2340" stroke="#fbbf24" strokeWidth="1.5" />
          <path d="M40.5 19 Q60 24 79.5 19 L80 24 Q60 29 40 24 Z" fill="#fbbf24" />
          <path d="M12 27 Q60 40 108 27 Q102 19 92 24 Q60 30 28 24 Q18 19 12 27 Z" fill="#1f2340" stroke="#fbbf24" strokeWidth="2" />
          <circle cx="60" cy="5" r="3" fill="#dc2626" />
        </g>
      )}
      {accessory === "grad" && (
        <g strokeLinejoin="round">
          <path d="M42 22 V32 Q60 40 78 32 V22 Z" fill="#1f2340" />
          <path d="M20 18 L60 4 L100 18 L60 32 Z" fill="#1f2340" stroke="#fff" strokeWidth="1.5" />
          <path d="M60 18 L90 22 V36" fill="none" stroke="#fbbf24" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="90" cy="38" r="3" fill="#fbbf24" />
        </g>
      )}
      {accessory === "catrina" && (
        <g stroke="#fff" strokeWidth="1.2">
          <path d="M34 28 Q60 6 86 28" fill="none" stroke="#16a34a" strokeWidth="4" strokeLinecap="round" />
          <circle cx="36" cy="27" r="6" fill="#f97316" /><circle cx="46" cy="14" r="6.5" fill="#ec4899" /><circle cx="60" cy="9" r="7" fill="#fbbf24" />
          <circle cx="74" cy="14" r="6.5" fill="#f97316" /><circle cx="84" cy="27" r="6" fill="#ec4899" />
          <g stroke="none" fill="#7c2d12"><circle cx="36" cy="27" r="2" /><circle cx="46" cy="14" r="2" /><circle cx="60" cy="9" r="2.2" /><circle cx="74" cy="14" r="2" /><circle cx="84" cy="27" r="2" /></g>
        </g>
      )}
      {accessory === "cupid" && (
        <g>
          <ellipse cx="60" cy="9" rx="20" ry="5" fill="none" stroke="#fbbf24" strokeWidth="4" />
          <path d="M42 22 Q36 14 36 9 M78 22 Q84 14 84 9" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
          <path d="M0 -3 C-6 -9 -12 -1 0 8 C12 -1 6 -9 0 -3 Z" transform="translate(36 8) scale(0.7)" fill="#f43f5e" stroke="#fff" strokeWidth="1.5" />
          <path d="M0 -3 C-6 -9 -12 -1 0 8 C12 -1 6 -9 0 -3 Z" transform="translate(84 8) scale(0.7)" fill="#f43f5e" stroke="#fff" strokeWidth="1.5" />
        </g>
      )}
      {accessory === "newyear" && (
        <g strokeLinejoin="round">
          <path d="M40 28 L58 3 L80 26 Z" fill="#fbbf24" stroke="#fff" strokeWidth="2" />
          <path d="M46 20 L64 12 M42 25 L72 19" stroke="#1f2340" strokeWidth="2.5" strokeOpacity="0.8" />
          <circle cx="58" cy="4" r="4" fill="#e5e7eb" stroke="#fff" strokeWidth="1" />
          <polygon points="92.0,5.0 93.8,9.6 98.7,9.8 94.9,12.9 96.1,17.7 92.0,15.0 87.9,17.7 89.1,12.9 85.3,9.8 90.2,9.6" fill="#fff" stroke="#fbbf24" strokeWidth="1.5" />
          <polygon points="30.0,11.0 31.2,14.4 34.8,14.5 31.9,16.6 32.9,20.0 30.0,18.0 27.1,20.0 28.1,16.6 25.2,14.5 28.8,14.4" fill="#fff" stroke="#fbbf24" strokeWidth="1.5" />
        </g>
      )}
      {glasses === "round" && (
        <g fill="#ffffff" fillOpacity="0.18" stroke="#1f2340" strokeWidth="3">
          <circle cx="48" cy="62" r="11" /><circle cx="72" cy="62" r="11" />
          <path d="M59 62 H61" fill="none" /><path d="M37 60 L30 57 M83 60 L90 57" fill="none" strokeLinecap="round" />
        </g>
      )}
      {glasses === "shades" && (
        <g>
          <path d="M34 55 H58 V66 Q58 74 48 74 Q34 74 34 64 Z M62 55 H86 V64 Q86 74 72 74 Q62 74 62 66 Z" fill="#0f172a" />
          <path d="M58 58 H62" stroke="#0f172a" strokeWidth="3" /><path d="M38 58 L52 58" stroke="#fff" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}
      {glasses === "stars" && (
        <g stroke="#1f2340" strokeWidth="2.5" strokeLinejoin="round" fill="#f472b6">
          <polygon points="48.0,49.0 51.5,57.1 60.4,58.0 53.7,63.9 55.6,72.5 48.0,68.0 40.4,72.5 42.3,63.9 35.6,58.0 44.5,57.1" /><polygon points="72.0,49.0 75.5,57.1 84.4,58.0 77.7,63.9 79.6,72.5 72.0,68.0 64.4,72.5 66.3,63.9 59.6,58.0 68.5,57.1" />
        </g>
      )}
      {glasses === "mask" && (
        <path fillRule="evenodd" d="M31 57 Q60 49 89 57 Q91 71 79 73 Q68 73 60 67 Q52 73 41 73 Q29 71 31 57 Z M40 63 a8 6 0 1 0 16 0 a8 6 0 1 0 -16 0 Z M64 63 a8 6 0 1 0 16 0 a8 6 0 1 0 -16 0 Z" fill="#dc2626" stroke="#fbbf24" strokeWidth="2" strokeLinejoin="round" />
      )}
      {extra === "mustache" && (
        <path d="M60 69 C56 64 46 66 46 71 C50 70 54 71 60 71 C66 71 70 70 74 71 C74 66 64 64 60 69 Z" fill="#3b2314" stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
      )}
      {extra === "bowtie" && (
        <g stroke="#fff" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M60 101 L44 93 V109 Z M60 101 L76 93 V109 Z" fill="#dc2626" />
          <circle cx="60" cy="101" r="4" fill="#991b1b" />
        </g>
      )}
      {extra === "headphones" && (
        <g stroke="#1f2340" strokeLinecap="round">
          <path d="M17 62 C14 8 106 8 103 62" fill="none" strokeWidth="5" />
          <rect x="9" y="52" width="14" height="26" rx="6" fill="#1f2340" />
          <rect x="97" y="52" width="14" height="26" rx="6" fill="#1f2340" />
          <rect x="12" y="57" width="4" height="16" rx="2" fill="#fff" fillOpacity="0.4" stroke="none" />
        </g>
      )}
      {accessory === "santa" && (
        <g>
          <path d="M36 30 Q40 6 72 8 Q74 20 78 28 Z" fill="#dc2626" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="33" y="25" width="48" height="8" rx="4" fill="#fff" />
          <circle cx="73" cy="8" r="5" fill="#fff" />
        </g>
      )}
      </g>
      </g>
    </svg>
  );
}
