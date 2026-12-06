// Dev-only comparison of the first MirAI art pack against the current avatar (Home 2.2 U2, experimental).
// Route: /app/mirai-lab (registered only when import.meta.env.DEV). Nothing here ships to production.
import { useEffect, useState } from "react";
import { Button, MiraiAvatar, Switch } from "@runly/ui";
import { miraiAssets, loadArtPack } from "../../lib/mirai/index.js";
import { CORE_COLORS } from "../../lib/mirai/corePack.js";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser.js";
import { SOUNDS } from "../../lib/mirai/sounds.js";
import anchors from "../../assets/mirai/core/anchors.json";
import { MiraiLayered, MiraiRendered } from "./MiraiViews.jsx";

const MOODS = ["idle", "happy", "love", "sleepy", "wow", "dizzy", "sad", "defeated"];
const ORIGINAL_MOODS = new Set(["idle", "happy", "love", "sleepy", "wow", "dizzy"]);
const SIZES = [40, 64, 76, 136];
const IMPLS = [["Original (SVG actual)", "original"], ["Ilustración PNG/WebP", "rendered"], ["Capas SVG", "layered"]];

function Anchors({ size }) {
  const pts = [anchors.anchors["hat-base"], anchors.anchors["mouth-top"], anchors.anchors.neck, ...anchors.anchors["ear-pair"], ...anchors.anchors["back-pair"], [48.5, 62], [71.5, 62]];
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className="pointer-events-none absolute inset-0" aria-hidden="true" data-testid="anchors-overlay">
      <rect x="20" y="0" width="80" height="20" fill="none" stroke="#e11d48" strokeWidth=".5" strokeDasharray="2 1.5" />
      <circle cx="60" cy="60" r="44" fill="none" stroke="#2563eb" strokeWidth=".5" strokeDasharray="2 1.5" />
      <rect x="30" y="47" width="60" height="32" rx="16" fill="none" stroke="#059669" strokeWidth=".5" strokeDasharray="2 1.5" />
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.4" fill="#e11d48" />)}
    </svg>
  );
}

function Cell({ impl, color, mood, size, onion, showAnchors }) {
  const original = <MiraiAvatar size={size} color={color} mood={ORIGINAL_MOODS.has(mood) ? mood : "idle"} animated />;
  const view = impl === "original" ? original : impl === "rendered" ? <MiraiRendered color={color} size={size} /> : <MiraiLayered color={color} mood={mood} size={size} />;
  return (
    <div className="relative inline-block" style={{ width: size, height: size }} data-impl={impl}>
      {view}
      {onion && impl !== "original" && <div className="pointer-events-none absolute inset-0 opacity-40 mix-blend-multiply" data-testid="onion">{original}</div>}
      {showAnchors && <Anchors size={size} />}
    </div>
  );
}

function AnchorReport() {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    (async () => {
      await loadArtPack("core");
      const [orb, visor, idle, sad] = await Promise.all([["layer", "orb"], ["layer", "visor"], ["mood", "idle"], ["mood", "sad"]].map(([k, i]) => miraiAssets.load(k, i)));
      const num = (s, re) => Number(re.exec(s)?.[1]);
      const r = num(orb, /<circle[^>]*\br="([\d.]+)"/), cx = num(orb, /<circle[^>]*cx="([\d.]+)"/);
      const vx = num(visor, /<rect[^>]*\bx="([\d.]+)"/), vw = num(visor, /<rect[^>]*\swidth="([\d.]+)"/);
      const eyeRects = [...idle.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
      const eyeCenters = eyeRects.map(([x, y, w, h]) => [x + w / 2, y + h / 2]);
      const ok = (cond) => (cond ? "coincide" : "NO coincide");
      setRows([
        ["Orbe: centro y radio", `cx ${cx}, r ${r} (brief: 60, 44)`, ok(Math.abs(r - 44) <= 1 && cx === 60)],
        ["Visor: x y ancho", `x ${vx}, ancho ${vw} (brief: 30, 60)`, ok(Math.abs(vx - 30) <= 0.5 && Math.abs(vw - 60) <= 1)],
        ["Ojos idle: centros", eyeCenters.map((c) => c.join(",")).join(" y "), ok(eyeCenters.length === 2 && eyeCenters[0][0] === 48.5 && eyeCenters[1][0] === 71.5 && eyeCenters[0][1] === 62)],
        ["Expresión sad dentro del visor", /M43 61/.test(sad) ? "ojos en y 61-68, boca en y 68-75" : "?", ok(/M43 61/.test(sad))],
        ["hat-base (60,20) sobre la curva del orbe", `tope del orbe y ${60 - r}`, ok(60 - r <= 20 && 60 - r >= 14)],
        ["Ilustración PNG/WebP", "una sola imagen: sin capas ni anclajes propios", "No aplica: ver superposición"],
      ]);
    })().catch((e) => setRows([["error", String(e), ""]]));
  }, []);
  return (
    <table className="w-full text-left text-sm" data-testid="anchor-report">
      <thead><tr className="border-b text-xs text-[hsl(var(--muted-foreground))]"><th className="py-1">Comprobación</th><th>Valor</th><th>Resultado</th></tr></thead>
      <tbody>{(rows ?? []).map(([a, b, c]) => <tr key={a} className="border-b last:border-0"><td className="py-1 pr-3">{a}</td><td className="pr-3 font-mono text-xs">{b}</td><td className={c === "NO coincide" ? "font-semibold text-red-600" : ""}>{c}</td></tr>)}</tbody>
    </table>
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
      <p className="text-xs text-[hsl(var(--muted-foreground))]" data-testid="sound-stats">Contexto de audio: {miraiSounds.stats().hasContext ? "creado" : "no creado"}; buffers decodificados: {miraiSounds.stats().buffers}; voces: {miraiSounds.stats().voices}. Previsualizar funciona aunque los sonidos estén desactivados.</p>
    </div>
  );
}

export default function MiraiLab() {
  const [dark, setDark] = useState(false);
  const [onion, setOnion] = useState(false);
  const [showAnchors, setShowAnchors] = useState(false);
  const [mood, setMood] = useState("idle");
  const [color, setColor] = useState("#7c3aed");
  return (
    <div className={`${dark ? "dark" : ""}`}>
      <div id="lab-root" className="h-screen overflow-auto bg-[hsl(var(--background))] p-4 text-[hsl(var(--foreground))] sm:p-8">
        <h1 className="text-xl font-semibold">Laboratorio de MirAI: primer paquete artístico</h1>
        <p className="mt-1 max-w-3xl text-sm text-[hsl(var(--muted-foreground))]">Solo desarrollo. Compara el avatar actual, la ilustración PNG/WebP y las capas SVG del paquete mirai-core-production-v1. El avatar actual no se modifica.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3" role="toolbar" aria-label="Opciones">
          <Button type="button" variant="outline" size="sm" onClick={() => setDark(!dark)}>{dark ? "Tema oscuro" : "Tema claro"}</Button>
          <label className="flex items-center gap-2 text-sm"><Switch checked={onion} onCheckedChange={setOnion} aria-label="Superponer original" /> Superponer el original</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={showAnchors} onCheckedChange={setShowAnchors} aria-label="Mostrar anclajes" /> Mostrar anclajes</label>
        </div>

        <section className="mt-6" aria-labelledby="lab-colors"><h2 id="lab-colors" className="font-medium">Los 8 colores</h2>
          <div className="mt-2 overflow-x-auto"><table className="text-sm"><thead><tr className="text-xs text-[hsl(var(--muted-foreground))]"><th className="pr-4 text-left">Color</th>{IMPLS.map(([l]) => <th key={l} className="px-3 text-left">{l}</th>)}</tr></thead>
            <tbody>{CORE_COLORS.map((c) => <tr key={c.id} data-color={c.id}><td className="py-2 pr-4 font-mono text-xs">{c.id}<br />{c.hex}</td>{IMPLS.map(([l, impl]) => <td key={l} className="px-2 py-2"><Cell impl={impl} color={c.hex} mood="idle" size={80} onion={onion} showAnchors={showAnchors} /></td>)}</tr>)}</tbody></table></div>
        </section>

        <section className="mt-8" aria-labelledby="lab-moods"><h2 id="lab-moods" className="font-medium">Expresiones</h2>
          <div className="mt-2 flex flex-wrap gap-2">{MOODS.map((m) => <Button key={m} type="button" size="sm" variant={m === mood ? "default" : "outline"} onClick={() => setMood(m)}>{m}{ORIGINAL_MOODS.has(m) ? "" : " (nueva)"}</Button>)}</div>
          <div className="mt-3 flex flex-wrap gap-6">{IMPLS.map(([l, impl]) => <figure key={l} className="text-center text-xs"><Cell impl={impl} color={color} mood={mood} size={136} onion={onion} showAnchors={showAnchors} /><figcaption>{l}{impl === "rendered" ? " (sin expresiones)" : ""}{impl === "original" && !ORIGINAL_MOODS.has(mood) ? " (sin esta expresión)" : ""}</figcaption></figure>)}</div>
          <div className="mt-3 flex flex-wrap gap-2">{CORE_COLORS.map((c) => <button key={c.id} type="button" aria-label={`Color ${c.id}`} onClick={() => setColor(c.hex)} className="h-6 w-6 cursor-pointer rounded-md border" style={{ background: c.hex, outline: c.hex === color ? "2px solid currentColor" : "none" }} />)}</div>
        </section>

        <section className="mt-8" aria-labelledby="lab-sizes"><h2 id="lab-sizes" className="font-medium">Tamaños: 40, 64, 76 y 136 px</h2>
          <div className="mt-2 space-y-3">{IMPLS.map(([l, impl]) => <div key={l} className="flex flex-wrap items-end gap-6" data-row={impl}><span className="w-44 text-xs text-[hsl(var(--muted-foreground))]">{l}</span>{SIZES.map((s) => <Cell key={s} impl={impl} color={color} mood="idle" size={s} onion={false} showAnchors={false} />)}</div>)}</div>
        </section>

        <section className="mt-8" aria-labelledby="lab-anchors"><h2 id="lab-anchors" className="font-medium">Correspondencia de anclajes (capas SVG)</h2><div className="mt-2"><AnchorReport /></div></section>
        <section className="mt-8" aria-labelledby="lab-sound"><h2 id="lab-sound" className="font-medium">Sonidos</h2><div className="mt-2"><SoundPanel /></div></section>
      </div>
    </div>
  );
}
