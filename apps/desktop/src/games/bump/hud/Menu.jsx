// Runly Bump main menu (F05 spec §2): the five Bumpies, play alone, play with coworkers (with pending invitations),
// statistics, settings and exit. Online entries reflect the server's answer; they never hide without a reason.
import { Button } from "@runly/ui";
import { BarChart3, LayoutGrid, Play, Settings2, Users } from "lucide-react";
import { CHARACTERS } from "../catalog.js";
import PoseCanvas from "./PoseCanvas.jsx";
import { artUrl } from "../brand.js";

// Premium Master Bundle hooks (F06-P): A2 backdrop per orientation and the L1 logo, used only when the files exist;
// otherwise the CSS gradient and the text title stay. The title text remains the accessible name either way.
const cssUrl = (u) => (u ? `url("${u}")` : undefined);

export default function Menu({ portraits, reduced, quality = "standard", access, invitations, onSolo, onTogether, onStats, onSettings, onExit }) {
  const pending = invitations.filter((i) => i.state === "lobby" || i.state === "ended").length;
  const onlineHint = !access ? "Comprobando acceso…" : access.online ? "Salas privadas con personas de tu empresa." : "No disponible ahora: entra para ver por qué.";
  const logo = artUrl("L1", quality);
  const backdrop = { "--bump-art-backdrop-l": cssUrl(artUrl("A2", quality, "landscape")), "--bump-art-backdrop-p": cssUrl(artUrl("A2", quality, "portrait")) };
  return (
    <div className="bump-setup bump-art-backdrop dark absolute inset-0 overflow-y-auto" style={backdrop} data-testid="bump-menu">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-6 px-4 pb-8 pt-20">
        <header className="flex flex-col items-center gap-3 text-center">
          <div className="flex items-end justify-center gap-1" aria-hidden>
            {CHARACTERS.map((c, i) => <PoseCanvas key={c.id} char={portraits[c.id]} characterId={c.id} clip={i === 2 ? "victory" : "idle"} size={i === 2 ? 76 : 56} reduced={reduced} />)}
          </div>
          <div>
            {logo
              ? <h2 className="flex justify-center"><img src={logo} alt="Runly Bump" className="h-auto w-[min(78vw,340px)]" decoding="async" /></h2>
              : <h2 className="bump-title text-4xl font-extrabold tracking-tight">Runly Bump</h2>}
            <p className="text-sm text-white/75">Último en pie: empuja a los demás fuera de Crystal Islands.</p>
          </div>
        </header>
        <nav className="flex flex-col gap-2" aria-label="Menú de Runly Bump">
          <Button type="button" className="bump-jelly-btn min-h-12 justify-start text-base" onClick={onSolo} data-testid="bump-menu-solo"><Play size={18} aria-hidden /> Jugar solo <span className="ml-auto text-xs font-normal opacity-80">contra bots</span></Button>
          <Button type="button" variant="secondary" className="bump-jelly-btn min-h-12 justify-start text-base" onClick={onTogether} data-testid="bump-menu-together" aria-describedby="bump-menu-online-hint">
            <Users size={18} aria-hidden /> Jugar con compañeros
            {pending > 0 && <span className="bump-count-badge ml-auto" data-testid="bump-menu-invites" aria-label={`${pending} ${pending === 1 ? "invitación pendiente" : "invitaciones pendientes"}`}>{pending}</span>}
          </Button>
          <p id="bump-menu-online-hint" className="-mt-1 px-1 text-xs text-white/60">{onlineHint}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" className="bump-jelly-btn min-h-11" onClick={onStats} data-testid="bump-menu-stats"><BarChart3 size={16} aria-hidden /> Estadísticas</Button>
            <Button type="button" variant="secondary" className="bump-jelly-btn min-h-11" onClick={onSettings} data-testid="bump-menu-settings"><Settings2 size={16} aria-hidden /> Ajustes</Button>
          </div>
          <Button type="button" variant="ghost" className="min-h-11" onClick={onExit}><LayoutGrid size={16} aria-hidden /> Volver a los juegos</Button>
        </nav>
      </div>
    </div>
  );
}
