// Orbit wardrobe: suit and accessory, with a live preview of the rig. The suit can follow the person's MirAI color
// (the only piece of MirAI V2 that carries into this character). Animates only while it is open.
import { useEffect, useRef } from "react";
import { Check, X } from "lucide-react";
import { ACCESSORIES, SUITS, suitForColor } from "./suit.js";
import { drawRig } from "./character.js";

function Preview({ art, look, reduced }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c.getContext("2d");
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    c.width = 180 * dpr; c.height = 200 * dpr;
    let raf = 0;
    const t0 = performance.now();
    const frame = (now) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(dpr, 0, 0, dpr, 90 * dpr, 104 * dpr);
      drawRig(ctx, art, { ...look, mood: null, steady: "happy" }, (now - t0) / 1000, { size: 170, pose: "idle", reduced });
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); c.width = 0; c.height = 0; };
  }, [art, look, reduced]);
  return <canvas ref={ref} className="h-[200px] w-[180px]" role="img" aria-label="Vista previa de MirAI con el traje elegido" />;
}

const chip = "flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#72e7ed]";
const on = "border-[#72e7ed] bg-[#72e7ed]/15 text-white";
const off = "border-white/15 bg-white/5 text-white/80 hover:bg-white/10";

export default function OrbitWardrobe({ art, look, miraiColor, reduced, onChange, onClose }) {
  const followSuit = suitForColor(miraiColor);
  return (
    <div className="orbit-panel flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl" role="group" aria-labelledby="orbit-wardrobe-title">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
        <h2 id="orbit-wardrobe-title" className="text-base font-semibold text-white">Personalizar a MirAI</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar personalización" className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#72e7ed]"><X size={18} aria-hidden /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <div className="flex justify-center"><Preview art={art} look={look} reduced={reduced} /></div>
        <p className="mt-3 text-xs font-medium tracking-wide text-white/60 uppercase">Traje</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={look.followsMirai} onClick={() => onChange({ suit: null })} className={`${chip} ${look.followsMirai ? on : off} col-span-2`}>
            <span className="h-4 w-4 shrink-0 rounded-full border border-white/30" style={{ background: miraiColor || SUITS[0].swatch }} aria-hidden />
            <span className="flex-1 text-left">Como mi MirAI <span className="text-white/55">({SUITS.find((s) => s.id === followSuit)?.label})</span></span>
            {look.followsMirai && <Check size={16} aria-hidden />}
          </button>
          {SUITS.map((s) => {
            const sel = !look.followsMirai && look.suit === s.id;
            return (
              <button key={s.id} type="button" aria-pressed={sel} onClick={() => onChange({ suit: s.id })} className={`${chip} ${sel ? on : off}`}>
                <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: s.swatch }} aria-hidden />
                <span className="flex-1 text-left">{s.label}</span>
                {sel && <Check size={16} aria-hidden />}
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-xs font-medium tracking-wide text-white/60 uppercase">Accesorio</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {ACCESSORIES.map((a) => (
            <button key={a.id} type="button" aria-pressed={look.accessory === a.id} onClick={() => onChange({ accessory: a.id })} className={`${chip} ${look.accessory === a.id ? on : off}`}>
              <span className="flex-1 text-left">{a.label}</span>
              {look.accessory === a.id && <Check size={16} aria-hidden />}
            </button>
          ))}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-white/55">El color de tu MirAI de Runly elige el traje si no escoges otro. Los sombreros y lentes de MirAI son de otro personaje y no se trasladan a este juego. Las insignias se ven de frente; en vuelo, MirAI lleva solo el halo o la antena.</p>
      </div>
    </div>
  );
}
