// Runly Bump settings (F05 spec §2, §10): sound, quality, reduced motion and controls for everyone; for company admins,
// online play, leaderboards and the Founder Preview member list (only when the instance runs the preview). The server
// re-checks every change; turning online play off closes the company's live rooms, so it asks first.
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, SegmentedControl, SwitchField } from "@runly/ui";
import { ArrowLeft, FlaskConical, Trash2, UserPlus } from "lucide-react";
import { runly } from "../../../lib/runly";
import { QUALITIES } from "../catalog.js";
import { useCompanyPeople } from "../../../modules/runly.chat/hooks/useCompanyPeople";
import { UserPickerItem } from "../../../modules/runly.chat/components/UserPicker";
import { apiError } from "../online/useBumpOnline.js";
import GameSoundControls from "../../shared/GameSoundControls.jsx";

const QUALITY = [{ value: "auto", label: "Automática" }, ...Object.entries(QUALITIES).map(([value, q]) => ({ value, label: q.label }))];

function PreviewMembers({ members, onSave }) {
  const { people, isLoading } = useCompanyPeople();
  const [adding, setAdding] = useState(false);
  const ids = new Set(members.map((m) => m.userId));
  const save = (next) => onSave(next.map((m) => m.userId));
  return (
    <div className="flex flex-col gap-2" data-testid="bump-preview-members">
      <p className="text-sm font-semibold text-white/90">Personas en la vista previa ({members.length})</p>
      {members.length === 0 && <p className="text-xs text-white/60">Nadie todavía. Agrega a las personas que probarán Runly Bump en línea.</p>}
      <ul className="flex flex-col gap-1">
        {members.map((m) => (
          <li key={m.userId} className="bump-row bg-white/5">
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
            <button type="button" className="bump-icon-btn" onClick={() => save(members.filter((x) => x.userId !== m.userId))} aria-label={`Quitar a ${m.name}`}><Trash2 size={16} aria-hidden /></button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAdding((v) => !v)} aria-expanded={adding}><UserPlus size={16} aria-hidden /> Agregar personas</Button>
      {adding && (isLoading ? <p className="text-sm text-white/60">Cargando personas…</p> : (
        <div className="max-h-56 overflow-y-auto rounded-md bg-white/5 p-1">
          {people.filter((p) => !ids.has(p.id)).slice(0, 40).map((u) => <UserPickerItem key={u.id} user={u} selected={false} onToggle={() => save([...members, { userId: u.id, name: u.displayName }])} />)}
        </div>
      ))}
    </div>
  );
}

function CompanyAdmin({ token }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [confirmOff, setConfirmOff] = useState(false);
  useEffect(() => { runly.games.settings(token).then(setS).catch((err) => setError(apiError(err, "No se pudieron cargar los ajustes de la empresa."))); }, [token]);
  const save = async (patch) => {
    setError(null);
    try {
      const out = await runly.games.saveSettings(patch, token);
      setS(await runly.games.settings(token));
      return out;
    } catch (err) { setError(apiError(err, "No se pudo guardar.")); return null; }
  };
  if (!s) return error ? <p className="text-sm text-red-100" role="alert">{error}</p> : null;
  if (!s.canManage) return null;
  return (
    <section className="flex flex-col gap-3 rounded-md bg-white/5 p-3" aria-labelledby="bump-admin-title" data-testid="bump-admin">
      <h3 id="bump-admin-title" className="text-sm font-semibold text-white/90">Empresa (administración)</h3>
      <SwitchField id="bump-mp" label="Multijugador en línea" description="Desactivarlo cierra las salas abiertas de tu empresa." checked={s.multiplayer} onChange={(v) => (v ? save({ multiplayer: true }) : setConfirmOff(true))} touchTarget />
      <SwitchField id="bump-lb" label="Clasificaciones" description="Semanal, mensual e histórica. Cada persona decide si aparece." checked={s.leaderboards} onChange={(v) => save({ leaderboards: v })} touchTarget />
      {s.preview?.active && <PreviewMembers members={s.preview.members} onSave={(previewUserIds) => save({ previewUserIds })} />}
      {error && <p className="text-sm text-red-100" role="alert">{error}</p>}
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title="Desactivar el multijugador" description="Las salas abiertas de tu empresa se cerrarán ahora y las partidas en curso no contarán." confirmLabel="Desactivar" onConfirm={async () => { await save({ multiplayer: false }); setConfirmOff(false); }} />
    </section>
  );
}

export default function Settings({ setup, set, reducedAuto, onToggleSound, token, access, showLab, onLab, onBack }) {
  const reduced = setup.reduced ?? reducedAuto;
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-settings">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-8 pt-20">
        <header className="flex items-start gap-2">
          <button type="button" className="bump-icon-btn shrink-0" onClick={onBack} aria-label="Volver al menú" data-testid="bump-back"><ArrowLeft size={18} aria-hidden /></button>
          <div><h2 className="text-2xl font-bold">Ajustes</h2><p className="text-sm text-white/70">Se guardan para ti en esta empresa.</p></div>
        </header>
        <GameSoundControls id="bump-sound" description="Comparte el sonido y el volumen con los juegos de MirAI." onToggle={onToggleSound} />
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-white/90">Calidad gráfica</span>
          <SegmentedControl ariaLabel="Calidad gráfica" size="lg" options={QUALITY} value={setup.quality} onChange={(v) => set({ quality: v })} />
          <span className="text-xs text-white/60">Automática baja la calidad en pantallas pequeñas o si el dispositivo se queda atrás.</span>
        </div>
        <SwitchField id="bump-reduced" label="Movimiento reducido" description="Sin rebotes, giros ni saltos de la cámara; los efectos se desvanecen." checked={reduced} onChange={(v) => set({ reduced: v })} touchTarget />
        <section className="flex flex-col gap-1" aria-label="Controles">
          <h3 className="text-sm font-semibold text-white/90">Controles</h3>
          <p className="text-xs text-white/65">Teclado: WASD o flechas para moverte, Espacio para Bump, E o Mayús para Brace, P o Escape para pausar (solo contra bots). En pantallas táctiles: joystick y botones.</p>
        </section>
        {access?.canManage && <CompanyAdmin token={token} />}
        {showLab && <Button type="button" variant="secondary" className="min-h-11" onClick={onLab} data-testid="bump-open-lab"><FlaskConical size={16} aria-hidden /> Laboratorio del motor (desarrollo)</Button>}
      </div>
    </div>
  );
}
