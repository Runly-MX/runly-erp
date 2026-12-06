// /color and /vestidor: MirAI's dressing room. A live preview (any expression, any visual state) with the hats, glasses,
// extras and color to choose from, plus the sound preferences of the character. Saved per device (miraiCostume).
import { useState } from "react";
import { Dices, RotateCcw, Shirt, Volume2 } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, MiraiAvatar, SegmentedControl, Switch } from "@runly/ui";
import { COLORS, EXTRAS, GLASSES, HATS, randomCostume, setColoring, setCostume, useMiraiCostume } from "../../lib/miraiCostume";
import { MOODS } from "../../lib/mirai/character.js";
import { useMiraiVisualState } from "../../lib/mirai/useMiraiVisualState.js";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser.js";

const LABELS = {
  party: "Fiesta", santa: "Navidad", crown: "Corona", tophat: "Sombrero de copa", cowboy: "Vaquero", charro: "Charro", grad: "Graduación", catrina: "Catrina", cupid: "Cupido", newyear: "Año Nuevo",
  round: "Redondos", shades: "Oscuros", stars: "Estrellas", mask: "Antifaz", mustache: "Bigote", bowtie: "Moño", headphones: "Audífonos", wings: "Alas",
  idle: "Normal", happy: "Feliz", love: "Enamorado", sleepy: "Dormido", wow: "Sorpresa", dizzy: "Mareado", sad: "Triste", defeated: "Derrotado",
};
const SECTIONS = [{ value: "hat", label: "Sombrero" }, { value: "glasses", label: "Lentes" }, { value: "extra", label: "Extras" }, { value: "color", label: "Color" }, { value: "sound", label: "Sonidos" }];
const LISTS = { hat: HATS, glasses: GLASSES, extra: EXTRAS };
const KEYS = { hat: "hat", glasses: "glasses", extra: "extra" };

function Option({ active, label, onClick, children }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className="flex cursor-pointer flex-col items-center gap-1 rounded-md border border-transparent p-1.5 text-[11px] text-[hsl(var(--muted-foreground))] outline-none transition-colors hover:bg-[hsl(var(--foreground)/0.06)] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 aria-pressed:border-[hsl(var(--foreground)/0.5)] aria-pressed:bg-[hsl(var(--foreground)/0.07)] aria-pressed:text-[hsl(var(--foreground))]">
      {children}
      <span className="max-w-[4.5rem] truncate">{label}</span>
    </button>
  );
}

function SoundSection() {
  const prefs = useMiraiSoundPrefs();
  return (
    <div className="space-y-4" data-testid="wardrobe-sounds">
      <label className="flex items-center justify-between gap-3 text-sm"><span>Sonidos de MirAI <span className="block text-xs text-[hsl(var(--muted-foreground))]">Desactivados por defecto; nunca suenan al iniciar sesión.</span></span><Switch checked={prefs.enabled} onCheckedChange={(v) => miraiSounds.setEnabled(v)} aria-label="Sonidos de MirAI" /></label>
      <label className="flex items-center gap-3 text-sm">Volumen <input type="range" min="0" max="1" step="0.05" value={prefs.volume} onChange={(e) => miraiSounds.setVolume(Number(e.target.value))} aria-label="Volumen de MirAI" className="flex-1" /> <span className="w-10 text-right tabular-nums">{Math.round(prefs.volume * 100)}%</span></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex items-center justify-between gap-2 text-sm">Personaje <Switch checked={prefs.channels.character} onCheckedChange={(v) => miraiSounds.setChannel("character", v)} aria-label="Sonidos del personaje" /></label>
        <label className="flex items-center justify-between gap-2 text-sm">Videojuego <Switch checked={prefs.channels.game} onCheckedChange={(v) => miraiSounds.setChannel("game", v)} aria-label="Sonidos del videojuego" /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["greeting", "Saludo"], ["success", "Éxito"], ["error", "Error"], ["jump", "Salto"], ["record", "Récord"]].map(([id, l]) => (
          <Button key={id} type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => miraiSounds.play(id, { preview: true })}><Volume2 size={13} aria-hidden />{l}</Button>
        ))}
      </div>
    </div>
  );
}

export default function MiraiColorDialog() {
  const costume = useMiraiCostume();
  const [section, setSection] = useState("hat");
  const [mood, setMood] = useState("idle");
  const [state, flash] = useMiraiVisualState("idle");
  const preview = { size: 136, animated: true, state, mood, accessory: costume.hat, glasses: costume.glasses, extra: costume.extra, color: costume.color };
  return (
    <Dialog open onOpenChange={(v) => { if (!v) setColoring(false); }}>
      <DialogContent size="lg">
        <DialogHeader icon={Shirt}>
          <DialogTitle>Vestidor de MirAI</DialogTitle>
          <DialogDescription>Elige sombrero, lentes, extras y color. Se guarda en este dispositivo.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-[11rem_1fr]">
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-44 w-44 items-center justify-center rounded-2xl bg-[hsl(var(--muted)/0.5)]" data-testid="wardrobe-preview"><MiraiAvatar {...preview} title="Vista previa de MirAI" /></div>
            <div className="flex flex-wrap justify-center gap-1" role="group" aria-label="Expresión">
              {MOODS.map((m) => <button key={m} type="button" aria-pressed={m === mood} onClick={() => setMood(m)} className="cursor-pointer rounded-full border px-2 py-0.5 text-[11px] text-[hsl(var(--muted-foreground))] aria-pressed:border-[hsl(var(--foreground)/0.5)] aria-pressed:text-[hsl(var(--foreground))]">{LABELS[m]}</button>)}
            </div>
            <div className="flex gap-1.5">
              <Button type="button" variant="outline" size="sm" onClick={() => { flash("greeting"); miraiSounds.play("greeting"); }}>Saludar</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => { flash("success"); miraiSounds.play("success"); }}>Celebrar</Button>
            </div>
          </div>
          <div className="min-w-0 space-y-3">
            <SegmentedControl options={SECTIONS} value={section} onChange={setSection} ariaLabel="Qué cambiar" variant="subtle" />
            {LISTS[section] && (
              <div className="grid max-h-72 grid-cols-3 gap-1 overflow-y-auto sm:grid-cols-4" data-testid={`options-${section}`}>
                <Option active={!costume[KEYS[section]]} label="Ninguno" onClick={() => setCostume({ [KEYS[section]]: null })}><MiraiAvatar size={48} color={costume.color} /></Option>
                {LISTS[section].map((id) => (
                  <Option key={id} active={costume[KEYS[section]] === id} label={LABELS[id]} onClick={() => setCostume({ [KEYS[section]]: id })}>
                    <MiraiAvatar size={48} color={costume.color} accessory={section === "hat" ? id : null} glasses={section === "glasses" ? id : null} extra={section === "extra" ? id : null} />
                  </Option>
                ))}
              </div>
            )}
            {section === "color" && (
              <div className="flex flex-wrap items-center gap-2" data-testid="options-color">
                {COLORS.map((c) => <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={costume.color === c} onClick={() => setCostume({ color: c })} className="size-9 cursor-pointer rounded-full border-2 border-transparent transition-transform hover:scale-110 aria-pressed:border-foreground" style={{ backgroundColor: c }} />)}
                <label className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs text-muted-foreground">Otro<input type="color" value={costume.color ?? "#7c3aed"} onChange={(e) => setCostume({ color: e.target.value })} className="size-5 cursor-pointer border-0 bg-transparent p-0" /></label>
                <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setCostume({ color: null })}><RotateCcw size={14} aria-hidden />Color original</Button>
              </div>
            )}
            {section === "sound" && <SoundSection />}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="gap-1.5" onClick={() => setCostume(randomCostume())}><Dices size={15} aria-hidden />Sorpresa</Button>
          <Button type="button" variant="outline" className="gap-1.5" onClick={() => setCostume({ hat: null, glasses: null, extra: null })}><RotateCcw size={15} aria-hidden />Quitar todo</Button>
          <Button type="button" onClick={() => setColoring(false)}>Listo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
