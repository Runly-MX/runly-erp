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
// blush) or "sleepy" (half-closed eyes). `accessory`: "party" | "santa" | "crown" | "tophat" | "cowboy" hat; `color`: any CSS color overriding the brand tint; `glasses`: "round" | "shades". The Home sets
// --mirai-gx / --mirai-gy (-1..1) on the svg so the eyes follow the cursor. Transform/opacity only.
export function MiraiAvatar({ size = 40, animated = false, state = "idle", mood = "idle", accessory = null, glasses = null, color = null, className, style, title = "MirAI", ...props }) {
  const uid = useId().replace(/:/g, "");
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
