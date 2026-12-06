// Dev-only comparison of the v2 MirAI art pack against the classic avatar (Home 2.2 U2). Route: /app/mirai-lab,
// registered only when import.meta.env.DEV. Nothing here ships to production.
import { useState } from "react";
import { Button, Switch } from "@runly/ui";
import { COLORS, EXTRAS, GLASSES, HATS } from "../../lib/miraiCostume";
import { MOODS } from "../../lib/mirai/character.js";
import { burst } from "../../lib/mirai/confetti.js";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser.js";
import { SOUNDS } from "../../lib/mirai/sounds.js";
import anchors from "../../assets/mirai/v2/anchors.json";
import { Classic, Rendered, V2 } from "./MiraiViews.jsx";

const SIZES = [16, 24, 32, 40, 56, 64, 76, 136];
const STATES = ["idle", "listening", "thinking", "greeting", "success", "error"];
const COMBOS = [
  { hat: "tophat", glasses: "round", extra: "bowtie" }, { hat: "crown", glasses: "shades", extra: "mustache" }, { hat: "santa", glasses: "stars", extra: "headphones" },
  { hat: "cowboy", glasses: "mask", extra: "wings" }, { hat: "catrina", glasses: "round", extra: "headphones" }, { hat: "newyear", glasses: "shades", extra: "bowtie" },
  { hat: "cupid", glasses: "stars", extra: "wings" }, { hat: "grad", glasses: "mask", extra: "mustache" }, { hat: "charro", glasses: "shades", extra: "mustache" }, { hat: "party", glasses: "round", extra: "wings" },
];

function Anchors({ size }) {
  const a = anchors.anchors;
  const pts = [a["hat-base"], a["mouth-top"], a.neck, ...a["ear-pair"], ...a["back-pair"], [48.5, 62], [71.5, 62]];
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className="pointer-events-none absolute inset-0" aria-hidden="true" data-testid="anchors-overlay">
      <rect x="20" y="0" width="80" height="20" fill="none" stroke="#e11d48" strokeWidth=".5" strokeDasharray="2 1.5" />
      <circle cx="60" cy="60" r="44" fill="none" stroke="#2563eb" strokeWidth=".5" strokeDasharray="2 1.5" />
      <rect x="30" y="47" width="60" height="32" rx="16" fill="none" stroke="#059669" strokeWidth=".5" strokeDasharray="2 1.5" />
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.4" fill="#e11d48" />)}
    </svg>
  );
}

function Cell({ impl, size, onion, showAnchors, ...avatar }) {
  const View = impl === "classic" ? Classic : impl === "rendered" ? Rendered : V2;
  return (
    <div className="relative inline-block" style={{ width: size, height: size }} data-impl={impl}>
      <View size={size} animated {...avatar} />
      {onion && impl !== "classic" && <div className="pointer-events-none absolute inset-0 opacity-40 mix-blend-multiply" data-testid="onion"><Classic size={size} animated={false} {...avatar} /></div>}
      {showAnchors && <Anchors size={size} />}
    </div>
  );
}

function SoundPanel() {
  const prefs = useMiraiSoundPrefs();
  const [, tick] = useState(0);
  return (
    <div className="space-y-3" data-testid="sound-panel">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm"><Switch checked={prefs.enabled} onCheckedChange={(v) => miraiSounds.setEnabled(v)} aria-label="Sonidos de MirAI" /> Sonidos de MirAI ({prefs.enabled ? "activados" : "desactivados"})</label>
        <label className="flex items-center gap-2 text-sm">Volumen <input type="range" min="0" max="1" step="0.05" value={prefs.volume} onChange={(e) => miraiSounds.setVolume(Number(e.target.value))} aria-label="Volumen" /> {Math.round(prefs.volume * 100)}%</label>
        {["character", "game"].map((c) => <label key={c} className="flex items-center gap-2 text-sm"><Switch checked={prefs.channels[c]} onCheckedChange={(v) => miraiSounds.setChannel(c, v)} aria-label={`Canal ${c}`} /> {c === "character" ? "Personaje" : "Videojuego"}</label>)}
        <Button type="button" variant="outline" size="sm" onClick={() => { miraiSounds.dispose(); tick((n) => n + 1); }}>Liberar recursos</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {Object.entries(SOUNDS).map(([id, s]) => <Button key={id} type="button" variant="outline" size="sm" onClick={() => miraiSounds.play(id, { preview: true }).then(() => tick((n) => n + 1))}>{s.label} <span className="ml-1 text-[10px] opacity-60">{s.channel === "game" ? "juego" : "personaje"}</span></Button>)}
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]" data-testid="sound-stats">Contexto de audio: {miraiSounds.stats().hasContext ? "creado" : "no creado"}; buffers: {miraiSounds.stats().buffers}; voces: {miraiSounds.stats().voices}.</p>
    </div>
  );
}

export default function MiraiLab() {
  const [dark, setDark] = useState(false);
  const [onion, setOnion] = useState(false);
  const [showAnchors, setShowAnchors] = useState(false);
  const [mood, setMood] = useState("idle");
  const [state, setState] = useState("idle");
  const [color, setColor] = useState("#7c3aed");
  const [replay, setReplay] = useState(0);
  const flags = { onion, showAnchors };
  return (
    <div className={dark ? "dark" : ""}>
      <div id="lab-root" className="h-screen overflow-auto bg-[hsl(var(--background))] p-4 text-[hsl(var(--foreground))] sm:p-8">
        <h1 className="text-xl font-semibold">Laboratorio de MirAI: paquete V2</h1>
        <p className="mt-1 max-w-3xl text-sm text-[hsl(var(--muted-foreground))]">Solo desarrollo. Compara el avatar clásico, el nuevo (capas SVG V2) y la ilustración de referencia del primer paquete.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3" role="toolbar" aria-label="Opciones">
          <Button type="button" variant="outline" size="sm" onClick={() => setDark(!dark)}>{dark ? "Tema oscuro" : "Tema claro"}</Button>
          <label className="flex items-center gap-2 text-sm"><Switch checked={onion} onCheckedChange={setOnion} aria-label="Superponer clásico" /> Superponer el clásico</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={showAnchors} onCheckedChange={setShowAnchors} aria-label="Mostrar anclajes" /> Mostrar anclajes</label>
          <Button type="button" variant="outline" size="sm" onClick={() => burst({ x: innerWidth / 2, y: 160 })}>Confeti (1.6 s)</Button>
        </div>

        <section className="mt-6" aria-labelledby="lab-colors"><h2 id="lab-colors" className="font-medium">Los 8 colores: clásico, V2 y ilustración de referencia</h2>
          <div className="mt-2 overflow-x-auto"><table className="text-sm"><tbody>{COLORS.map((c) => <tr key={c} data-color={c}><td className="py-1 pr-3 font-mono text-xs">{c}</td>{["classic", "v2", "rendered"].map((impl) => <td key={impl} className="px-2 py-1"><Cell impl={impl} color={c} mood="idle" size={80} {...flags} /></td>)}</tr>)}</tbody></table></div>
        </section>

        <section className="mt-8" aria-labelledby="lab-wardrobe"><h2 id="lab-wardrobe" className="font-medium">Vestuario: cada pieza, clásico a la izquierda y V2 a la derecha</h2>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="wardrobe-grid">
            {[...HATS.map((h) => ["accessory", h]), ...GLASSES.map((g) => ["glasses", g]), ...EXTRAS.map((e) => ["extra", e])].map(([prop, id]) => (
              <figure key={prop + id} className="text-center text-xs" data-piece={id}>
                <div className="flex justify-center gap-1"><Cell impl="classic" size={72} {...{ [prop]: id }} {...flags} /><Cell impl="v2" size={72} {...{ [prop]: id }} {...flags} /></div>
                <figcaption>{id}</figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section className="mt-8" aria-labelledby="lab-combos"><h2 id="lab-combos" className="font-medium">Combinaciones de tres accesorios a la vez (sombrero + lentes + extra)</h2>
          <div className="mt-2 flex flex-wrap gap-4" data-testid="combos">{COMBOS.map((c, i) => <figure key={i} className="text-center text-xs"><div className="flex gap-1"><Cell impl="classic" size={96} accessory={c.hat} glasses={c.glasses} extra={c.extra} color={COLORS[i % 8]} {...flags} /><Cell impl="v2" size={96} accessory={c.hat} glasses={c.glasses} extra={c.extra} color={COLORS[i % 8]} {...flags} /></div><figcaption>{c.hat} + {c.glasses} + {c.extra}</figcaption></figure>)}</div>
        </section>

        <section className="mt-8" aria-labelledby="lab-moods"><h2 id="lab-moods" className="font-medium">Expresiones (8) y estados visuales</h2>
          <div className="mt-2 flex flex-wrap gap-2">{MOODS.map((m) => <Button key={m} type="button" size="sm" variant={m === mood ? "default" : "outline"} onClick={() => setMood(m)}>{m}</Button>)}</div>
          <div className="mt-2 flex flex-wrap gap-2">{STATES.map((s) => <Button key={s} type="button" size="sm" variant={s === state ? "default" : "outline"} onClick={() => { setState(s); setReplay((n) => n + 1); }}>{s}</Button>)}</div>
          <div className="mt-3 flex flex-wrap gap-6" key={replay}>{["classic", "v2"].map((impl) => <figure key={impl} className="text-center text-xs"><Cell impl={impl} color={color} mood={mood} state={state} size={136} {...flags} /><figcaption>{impl === "classic" ? "Clásico" : "V2"}</figcaption></figure>)}</div>
          <div className="mt-3 flex flex-wrap gap-4" data-testid="all-moods">{MOODS.map((m) => <figure key={m} className="text-center text-xs"><Cell impl="v2" size={72} color={color} mood={m} {...flags} /><figcaption>{m}</figcaption></figure>)}</div>
          <div className="mt-3 flex flex-wrap gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={`Color ${c}`} onClick={() => setColor(c)} className="h-6 w-6 cursor-pointer rounded-md border" style={{ background: c, outline: c === color ? "2px solid currentColor" : "none" }} />)}</div>
        </section>

        <section className="mt-8" aria-labelledby="lab-sizes"><h2 id="lab-sizes" className="font-medium">Tamaños: 40, 64, 76 y 136 px</h2>
          <div className="mt-2 space-y-3">{[["Clásico", "classic"], ["V2", "v2"], ["Ilustración", "rendered"]].map(([l, impl]) => <div key={l} className="flex flex-wrap items-end gap-6" data-row={impl}><span className="w-24 text-xs text-[hsl(var(--muted-foreground))]">{l}</span>{SIZES.map((s) => <Cell key={s} impl={impl} color={color} mood="idle" size={s} {...flags} />)}</div>)}
            <div className="flex flex-wrap items-end gap-6" data-row="outfit"><span className="w-24 text-xs text-[hsl(var(--muted-foreground))]">V2 con atuendo</span>{SIZES.map((s) => <Cell key={s} impl="v2" color={color} accessory="crown" glasses="round" extra="bowtie" size={s} {...flags} />)}</div></div>
        </section>

        <section className="mt-8" aria-labelledby="lab-sound"><h2 id="lab-sound" className="font-medium">Sonidos</h2><div className="mt-2"><SoundPanel /></div></section>
      </div>
    </div>
  );
}
