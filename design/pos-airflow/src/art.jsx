import { Icon } from './kit.jsx'
import { useApp } from './state.jsx'

// Flat product illustrations, drawn for this demo (no third-party brands or photos). Light always comes from the left.
const shade = 'rgba(0,0,0,.13)', glow = 'rgba(255,255,255,.32)'
const Lines = ({ x, y, w, c }) => <g fill={c}><rect x={x} y={y} width={w} height="4" rx="2" /><rect x={x} y={y + 8} width={w * 0.6} height="3" rx="1.5" opacity=".6" /></g>

const ART = {
  bag: (a, b) => <><path d="M34 24h52l5 14v64q0 6-6 6H35q-6 0-6-6V38z" fill={a} /><path d="M34 24h52l5 14H29z" fill={shade} /><path d="M76 38h15v64q0 6-6 6h-9z" fill={shade} /><rect x="40" y="54" width="40" height="36" rx="4" fill={b} /><circle cx="60" cy="65" r="6" fill={a} /><Lines x={47} y={76} w={26} c={a} /><rect x="33" y="42" width="4" height="58" rx="2" fill={glow} /></>,
  carton: (a, b) => <><path d="M42 12h36v12H42z" fill={a} /><path d="M42 24h36l10 18H32z" fill={b} /><path d="M42 24h36l10 18H32z" fill="rgba(0,0,0,.07)" /><path d="M32 42h56v62q0 4-4 4H36q-4 0-4-4z" fill={b} /><path d="M32 70q14-12 28 0t28 0v34q0 4-4 4H36q-4 0-4-4z" fill={a} /><path d="M74 42h14v62q0 4-4 4H74z" fill="rgba(0,0,0,.1)" /><Lines x={42} y={51} w={26} c={a} /></>,
  loaf: (a, b) => <><path d="M14 78q0-38 46-38t46 38q0 18-14 18H28q-14 0-14-18z" fill={a} /><path d="M14 80q4 16 14 16h64q10 0 14-16-46 12-92 0z" fill={shade} /><g stroke={b} strokeWidth="6" strokeLinecap="round" fill="none"><path d="M36 54q8 6 8 18M56 48q8 6 8 20M76 51q8 6 8 18" /></g><path d="M22 66q6-14 20-19" stroke={glow} strokeWidth="4" strokeLinecap="round" fill="none" /></>,
  avocado: (a, b) => <><path d="M58 14c14 0 16 18 22 32 6 13 14 20 14 34 0 18-15 30-34 30S26 98 26 80c0-14 8-21 14-34 5-14 4-32 18-32z" fill="#33502b" /><path d="M58 22c9 0 10 15 16 28 5 12 12 18 12 30 0 14-11 22-26 22s-26-8-26-22c0-12 7-18 12-30 5-13 3-28 12-28z" fill={b} /><path d="M60 102c15 0 26-8 26-22 0-5-1-8-3-12 0 20-18 30-44 28 5 4 13 6 21 6z" fill="rgba(77,122,58,.35)" /><circle cx="60" cy="78" r="15" fill="#7a4a2b" /><circle cx="55" cy="73" r="4" fill={glow} /></>,
  water: (a, b) => <><rect x="50" y="10" width="20" height="12" rx="3" fill={a} /><path d="M52 22h16v8c0 8 12 10 12 24v48q0 8-8 8H48q-8 0-8-8V54c0-14 12-16 12-24z" fill={b} /><path d="M40 58h40v44q0 8-8 8H48q-8 0-8-8z" fill={a} opacity=".4" /><rect x="40" y="62" width="40" height="24" fill={a} /><Lines x={48} y={69} w={24} c="#fff" /><path d="M72 40c5 4 8 7 8 14v48q0 8-8 8h-3V40z" fill="rgba(0,60,80,.12)" /><rect x="45" y="48" width="4" height="54" rx="2" fill="rgba(255,255,255,.7)" /></>,
  jar: (a, b) => <><rect x="36" y="18" width="48" height="14" rx="4" fill="#5b4a3a" /><path d="M38 32h44q8 4 8 14v52q0 10-10 10H40q-10 0-10-10V46q0-10 8-14z" fill={a} /><path d="M76 32h6q8 4 8 14v52q0 10-10 10h-4z" fill={shade} /><rect x="30" y="56" width="60" height="32" fill={b} /><circle cx="45" cy="72" r="7" fill={a} /><Lines x={58} y={67} w={24} c="#5b4a3a" /><rect x="35" y="42" width="4" height="58" rx="2" fill={glow} /></>,
  cheese: (a, b) => <><ellipse cx="60" cy="72" rx="44" ry="28" fill={a} /><ellipse cx="60" cy="64" rx="44" ry="28" fill={b} /><g fill="none" stroke="#dcca92" strokeWidth="4"><ellipse cx="60" cy="64" rx="33" ry="20" /><ellipse cx="60" cy="64" rx="21" ry="12" /><ellipse cx="60" cy="64" rx="9" ry="5" /></g><path d="M100 72q-2 18-40 20" stroke={shade} strokeWidth="4" fill="none" /></>,
  bottle: (a, b) => <><rect x="52" y="8" width="16" height="14" rx="2" fill="#c9a94e" /><path d="M53 22h14v16c0 8 13 10 13 24v42q0 6-6 6H46q-6 0-6-6V62c0-14 13-16 13-24z" fill={a} /><path d="M69 42c6 5 11 9 11 20v42q0 6-6 6h-5z" fill={shade} /><rect x="40" y="66" width="40" height="30" fill={b} /><Lines x={48} y={75} w={24} c={a} /><rect x="45" y="60" width="4" height="46" rx="2" fill={glow} /></>,
  tomato: (a, b) => <><ellipse cx="60" cy="68" rx="32" ry="40" fill={a} /><path d="M78 35c22 20 18 66-14 73 16-18 22-46 14-73z" fill={shade} /><path d="M60 34l-18 6 10-11-9-9 14 3 4-11 4 11 14-3-9 9 10 11z" fill={b} /><path d="M38 54q-6 14-2 28" stroke={glow} strokeWidth="5" strokeLinecap="round" fill="none" /></>,
  eggs: (a, b) => <>{[30, 50, 70, 90].map((x) => <ellipse key={x} cx={x} cy="56" rx="11" ry="15" fill={b} />)}<path d="M16 62h88l-6 30q-1 6-8 6H30q-7 0-8-6z" fill={a} /><g fill={shade}><path d="M36 62h8l-4 12zM56 62h8l-4 12zM76 62h8l-4 12z" /></g><rect x="36" y="78" width="48" height="10" rx="3" fill={b} /></>,
  bar: (a, b) => <g transform="rotate(-12 60 60)"><rect x="36" y="14" width="48" height="92" rx="4" fill={a} /><path d="M36 14h48v14H36z" fill={b} /><path d="M36 92h48v10q0 4-4 4H40q-4 0-4-4z" fill={b} /><path d="M74 14h10v92H74z" fill={shade} /><circle cx="59" cy="50" r="9" fill="none" stroke={b} strokeWidth="3" /><Lines x={46} y={68} w={26} c={b} /></g>,
  box: (a, b) => <><path d="M26 38l12-14h56v14z" fill={a} /><path d="M26 38l12-14h56v14z" fill={glow} /><rect x="26" y="38" width="58" height="66" rx="2" fill={a} /><path d="M84 38l10-14v64l-10 16z" fill={a} /><path d="M84 38l10-14v64l-10 16z" fill="rgba(0,0,0,.25)" /><rect x="34" y="50" width="42" height="40" rx="3" fill={b} /><path d="M55 56c10 4 10 16 0 20-10-4-10-16 0-20z" fill={a} /><rect x="44" y="81" width="22" height="3" rx="1.5" fill={a} /></>,
  cup: (a, b) => <><ellipse cx="60" cy="28" rx="34" ry="7" fill={b} /><path d="M27 32h66l-7 70q-1 8-9 8H43q-8 0-9-8z" fill={a} /><path d="M80 32h13l-7 70q-1 8-9 8h-5z" fill="rgba(0,0,0,.08)" /><path d="M30 56h60l-3 28H33z" fill={b} /><Lines x={44} y={65} w={32} c="#fff" /></>,
  banana: (a, b) => <><path d="M24 34c2 40 26 62 66 58 6-1 8-7 3-10-26-6-44-22-52-52-2-6-17-4-17 4z" fill={a} /><path d="M24 34c2 40 26 62 66 58 3 0 5-2 6-4-36 2-58-18-64-60-5 0-8 2-8 6z" fill={shade} /><path d="M26 22l12-2 3 10-15 4z" fill={b} /><path d="M44 36c8 22 22 36 42 43" stroke={glow} strokeWidth="4" fill="none" strokeLinecap="round" /></>,
  sack: (a, b) => <><path d="M32 18h56l-4 10q10 30 6 72-1 8-8 8H38q-7 0-8-8-4-42 6-72z" fill={a} /><path d="M78 28h6q10 30 6 72-1 8-8 8H72q10-40 6-80z" fill="rgba(0,0,0,.08)" /><path d="M36 28h48" stroke={b} strokeWidth="3" strokeDasharray="5 4" /><rect x="38" y="46" width="44" height="42" rx="22" fill={b} /><Lines x={47} y={62} w={26} c={a} /></>,
  can: (a, b) => <><path d="M38 16h44l5 8v74l-6 10H39l-6-10V24z" fill={a} /><ellipse cx="60" cy="18" rx="22" ry="4" fill="#cfd6dc" /><path d="M76 16h6l5 8v74l-6 10h-5z" fill={shade} /><circle cx="57" cy="60" r="17" fill={b} /><path d="M57 43v34M40 60h34M45 48l24 24M69 48L45 72" stroke={a} strokeWidth="2.5" /><path d="M36 99h48l-3 9H39z" fill="#cfd6dc" /><rect x="38" y="28" width="4" height="66" rx="2" fill={glow} /></>,
  concha: (a, b) => <><path d="M14 76q0-40 46-40t46 40q0 18-46 18T14 76z" fill={a} /><path d="M18 70q2-30 42-30t42 30q-8 10-42 10T18 70z" fill={b} /><g stroke={a} strokeWidth="3" fill="none"><path d="M60 40v40M60 42q-18 10-20 36M60 42q18 10 20 36M58 41q-30 6-34 34M62 41q30 6 34 34" /></g></>,
  soap: (a, b) => <><rect x="18" y="42" width="84" height="46" rx="14" fill={a} /><rect x="18" y="36" width="84" height="46" rx="14" fill={b} /><rect x="32" y="46" width="56" height="26" rx="10" fill="none" stroke={a} strokeWidth="3" /><Lines x={44} y={55} w={32} c={a} /></>,
  jug: (a, b) => <><rect x="38" y="10" width="20" height="14" rx="3" fill={b} /><path d="M36 24h26c20 2 30 12 30 30v46q0 8-8 8H34q-8 0-8-8V40q0-12 10-16z" fill={a} /><path d="M66 38q12 2 12 16v10H66z" fill="rgba(255,255,255,.85)" /><path d="M84 36c6 5 8 10 8 18v46q0 8-8 8h-6V70z" fill={shade} /><rect x="34" y="72" width="42" height="26" rx="4" fill={b} /><Lines x={42} y={80} w={26} c={a} /><rect x="31" y="40" width="4" height="58" rx="2" fill={glow} /></>,
}

const CAT_ICON = { cafe: 'Coffee', lacteos: 'Milk', pan: 'Croissant', frutas: 'Apple', despensa: 'Wheat', bebidas: 'CupSoda', hogar: 'House' }
const PHOTOS = new Set(['cafe', 'leche', 'masa', 'aguacate', 'miel', 'queso', 'aceite', 'tomate', 'huevo', 'choco', 'yogur', 'platano', 'toronja', 'concha', 'salsa', 'jabon', 'te'])

/** The product picture, always decorative: the name is next to it. Without a picture, its category. A missing file never shows a broken image. */
export function Pic({ p }) {
  const { s } = useApp(), src = s.custom[p.id] ?? (s.pics === 'photo' && PHOTOS.has(p.id) ? `photos/${p.id}.webp` : null)
  if (src) return <span className="pic"><img src={src} alt="" draggable="false" decoding="async" /></span>
  if (s.pics === 'art' && p.art) return <span className="pic pic-art" style={{ '--p': p.c }}><svg viewBox="0 0 120 120" aria-hidden="true">{ART[p.art](p.c, p.c2)}</svg></span>
  return <span className="pic pic-none"><Icon n={CAT_ICON[p.cat]} size={28} /></span>
}

/** Single-ink Runly isotype, traced from runly-isotipo-alter-blue.png. Takes the text colour. */
export const Mark = ({ size = 28 }) => (
  <svg viewBox="180 200 920 900" width={size} height={size} aria-label="Runly" role="img" fill="currentColor">
    <path d="M272 222H828C960 222 1076 340 1076 488 1076 640 960 757 800 757H747L990 1040C1000 1055 990 1077 972 1077H740Q718 1077 702 1058L365 670C340 640 360 596 410 596H735C785 596 822 560 822 512 822 465 785 428 750 428H384L494 540Q496 547 488 547H310C255 547 204 490 204 435V290C204 250 235 222 272 222Z" />
    <path d="M362 704L653 1042C662 1055 655 1077 636 1077H488Q465 1077 447 1056L360 952Q342 930 342 905V712Q344 695 362 704Z" />
  </svg>
)
