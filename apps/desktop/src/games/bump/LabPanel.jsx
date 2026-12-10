// Lab settings, commands, inspector and live measurements. Values are labelled as measured in this browser: they are not
// device results.
import { Pause, Play, RotateCcw, StepForward, Waves } from "lucide-react";
import { Button, SelectField, SwitchField } from "@runly/ui";
import { CHARACTERS, QUALITIES } from "./catalog.js";

const COUNT = Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? "Solo tú" : `Tú + ${i} de prueba` }));
const BEHAVIOUR = [{ value: "still", label: "Quietos" }, { value: "wander", label: "Deambulan" }, { value: "bump", label: "Embisten" }];
const RIVALS = [{ value: "mixed", label: "Variados" }, { value: "same", label: "Igual al tuyo" }];
const QUALITY = [{ value: "auto", label: "Automática" }, ...Object.entries(QUALITIES).map(([value, q]) => ({ value, label: `${q.label} (${q.size})` }))];
const CAP = [{ value: "0", label: "Sin límite" }, { value: "30", label: "30 fps" }, { value: "20", label: "20 fps" }];

function Stat({ label, value, testid }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <dt className="text-white/60">{label}</dt>
      <dd className="font-semibold text-white tabular-nums" data-testid={testid}>{value}</dd>
    </div>
  );
}

export default function LabPanel({ settings, set, stats, paused, onCollapse, onRestore, onReset, onTogglePause, onStep }) {
  const toggle = (key) => (v) => set({ [key]: v });
  const insp = (key) => (v) => set({ inspector: { ...settings.inspector, [key]: v } });
  return (
    <div className="bump-panel flex flex-col gap-4 p-4" data-testid="bump-panel">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-white">Partida de prueba</h2>
        <SelectField label="Tu Bumpy" value={settings.character} onValueChange={(v) => set({ character: v })} options={CHARACTERS.map((c) => ({ value: c.id, label: c.name }))} />
        <SelectField label="Participantes" value={String(settings.count)} onValueChange={(v) => set({ count: Number(v) })} options={COUNT} />
        <SelectField label="Rivales" value={settings.rivals} onValueChange={(v) => set({ rivals: v })} options={RIVALS} />
        <SelectField label="Comportamiento de prueba" value={settings.behaviour} onValueChange={(v) => set({ behaviour: v })} options={BEHAVIOUR} />
        <SwitchField id="bump-crystal" label="Cristal central" checked={settings.crystal} onChange={toggle("crystal")} touchTarget />
        <SwitchField id="bump-auto" label="Colapso automático (8 s)" checked={settings.autoCollapse} onChange={toggle("autoCollapse")} touchTarget />
        <SwitchField id="bump-respawn" label="Reaparecer al caer" checked={settings.respawn} onChange={toggle("respawn")} touchTarget />
        <SwitchField id="bump-framing" label="Cámara adaptable (como en la partida)" checked={!!settings.framing} onChange={toggle("framing")} touchTarget />
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" className="min-h-11" onClick={onCollapse} data-testid="bump-collapse"><Waves size={16} aria-hidden /> Colapsar anillo</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onRestore} data-testid="bump-restore">Restaurar</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onTogglePause} data-testid="bump-pause-panel">{paused ? <><Play size={16} aria-hidden /> Reanudar</> : <><Pause size={16} aria-hidden /> Pausar</>}</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onStep} disabled={!paused} data-testid="bump-step"><StepForward size={16} aria-hidden /> Un paso</Button>
          <Button type="button" variant="secondary" className="col-span-2 min-h-11" onClick={onReset} data-testid="bump-reset"><RotateCcw size={16} aria-hidden /> Reiniciar</Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-white">Gráficos</h2>
        <SelectField label="Calidad" value={settings.quality} onValueChange={(v) => set({ quality: v })} options={QUALITY} />
        <SelectField label="Limitar fotogramas" value={String(settings.frameCap)} onValueChange={(v) => set({ frameCap: Number(v) })} options={CAP} />
        <SwitchField id="bump-touch" label="Controles táctiles" checked={settings.touch} onChange={toggle("touch")} touchTarget />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-white">Inspector</h2>
        <SwitchField id="bump-i-col" label="Colisiones" checked={settings.inspector.collisions} onChange={insp("collisions")} touchTarget />
        <SwitchField id="bump-i-piv" label="Pivotes" checked={settings.inspector.pivots} onChange={insp("pivots")} touchTarget />
        <SwitchField id="bump-i-vec" label="Velocidad e impulsos" checked={settings.inspector.vectors} onChange={insp("vectors")} touchTarget />
        <SwitchField id="bump-i-til" label="Losetas (toca una para colapsarla)" checked={settings.inspector.tiles} onChange={insp("tiles")} touchTarget />
      </section>

      <section aria-label="Mediciones en este navegador">
        <h2 className="mb-2 text-sm font-semibold text-white">Mediciones (este navegador)</h2>
        <dl className="flex flex-col gap-1.5">
          <Stat label="Tick" value={stats.tick} testid="bump-stat-tick" />
          <Stat label="Tiempo simulado / real" value={`${stats.simS.toFixed(1)} s / ${stats.realS.toFixed(1)} s`} />
          <Stat label="Relación" value={stats.ratio.toFixed(2)} testid="bump-stat-ratio" />
          <Stat label="FPS / p95" value={`${stats.fps} / ${stats.p95} ms`} />
          <Stat label="Nivel" value={stats.tier} />
          <Stat label="Calidad activa" value={stats.quality} />
          <Stat label="Imágenes" value={`${stats.images} (${stats.decodedMB} MB decodificados)`} />
          <Stat label="Losetas / muerte súbita" value={`${stats.tiles} / ${stats.sudden}`} />
        </dl>
      </section>
    </div>
  );
}
