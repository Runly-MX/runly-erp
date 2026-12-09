// Match setup: your Bumpy (the five originals), rival bots, difficulty, rounds to win, quality and reduced motion.
// Settings are remembered per company and person (gameStore prefs). The engine lab stays reachable as a developer option.
import { Button, SegmentedControl, SwitchField } from "@runly/ui";
import { FlaskConical, Globe, Play } from "lucide-react";
import { BOT_LEVELS } from "../../../../../shared/games/bump/bots/levels.js";
import { CHARACTERS, QUALITIES } from "../catalog.js";
import PoseCanvas from "./PoseCanvas.jsx";

const LEVEL_HINT = { easy: "Reaccionan tarde y a veces se caen solos.", normal: "Te buscan y a veces se protegen.", hard: "Rápidos, se protegen y te empujan hacia el borde." };
const BOTS = Array.from({ length: 7 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
const ROUNDS = [1, 2, 3].map((n) => ({ value: String(n), label: String(n) }));
const QUALITY = [{ value: "auto", label: "Automática" }, ...Object.entries(QUALITIES).map(([value, q]) => ({ value, label: q.label }))];

function Field({ label, children, hint }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold text-white/90">{label}</span>
      {children}
      {hint && <span className="text-xs text-white/60">{hint}</span>}
    </div>
  );
}

export default function Setup({ setup, set, portraits, reducedAuto, onPlay, onOnline, onLab, showLab }) {
  const reduced = setup.reduced ?? reducedAuto;
  const pickKey = (e, i) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = CHARACTERS[(i + step + CHARACTERS.length) % CHARACTERS.length];
    set({ character: next.id });
    e.currentTarget.parentElement.querySelector(`[data-char="${next.id}"]`)?.focus();
  };
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-setup">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-8 pt-20">
        <header>
          <h2 className="text-2xl font-bold">Último en pie</h2>
          <p className="text-sm text-white/70">Empuja a los demás fuera de Crystal Islands. La isla se desmorona cada 8 segundos.</p>
        </header>

        <Field label="Tu Bumpy">
          <div role="radiogroup" aria-label="Tu Bumpy" className="grid grid-cols-5 gap-2">
            {CHARACTERS.map((c, i) => {
              const on = setup.character === c.id;
              return (
                <button
                  key={c.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-char={c.id} data-testid={`bump-char-${c.id}`}
                  onClick={() => set({ character: c.id })} onKeyDown={(e) => pickKey(e, i)}
                  className={`bump-pick flex flex-col items-center gap-1 rounded-md p-1.5 ${on ? "bump-pick-on" : ""}`}
                >
                  <PoseCanvas char={portraits[c.id]} characterId={c.id} clip="idle" size={56} reduced />
                  <span className="text-xs font-semibold">{c.name}</span>
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Bots rivales" hint={`${setup.bots + 1} participantes en total.`}>
          <SegmentedControl ariaLabel="Bots rivales" size="lg" options={BOTS} value={String(setup.bots)} onChange={(v) => set({ bots: Number(v) })} />
        </Field>

        <Field label="Dificultad">
          <SegmentedControl ariaLabel="Dificultad" size="lg" options={Object.entries(BOT_LEVELS).map(([value, l]) => ({ value, label: l.label, description: LEVEL_HINT[value] }))} value={setup.level} onChange={(v) => set({ level: v })} />
        </Field>

        <Field label="Rondas para ganar" hint={`Como máximo ${2 * setup.roundsToWin + 1} rondas; si nadie llega, decide la clasificación o hay empate.`}>
          <SegmentedControl ariaLabel="Rondas para ganar" size="lg" options={ROUNDS} value={String(setup.roundsToWin)} onChange={(v) => set({ roundsToWin: Number(v) })} />
        </Field>

        <Field label="Calidad gráfica">
          <SegmentedControl ariaLabel="Calidad gráfica" size="lg" options={QUALITY} value={setup.quality} onChange={(v) => set({ quality: v })} />
        </Field>

        <SwitchField id="bump-reduced" label="Movimiento reducido" description="Sin rebotes, giros ni saltos de la cámara; los efectos se desvanecen." checked={reduced} onChange={(v) => set({ reduced: v })} touchTarget />

        <p className="text-xs text-white/60">Teclado: WASD o flechas para moverte, Espacio para Bump, E o Mayús para Brace, P o Escape para pausar. En pantallas táctiles: joystick y botones.</p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" className="min-h-12 flex-1 text-base" onClick={onPlay} data-testid="bump-play"><Play size={18} aria-hidden /> Jugar</Button>
          {onOnline && <Button type="button" variant="secondary" className="min-h-12 flex-1 text-base" onClick={onOnline} data-testid="bump-online"><Globe size={18} aria-hidden /> Jugar en línea</Button>}
          {showLab && <Button type="button" variant="secondary" className="min-h-12" onClick={onLab} data-testid="bump-open-lab"><FlaskConical size={16} aria-hidden /> Laboratorio del motor</Button>}
        </div>
      </div>
    </div>
  );
}
