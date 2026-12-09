// "Jugar con compañeros" (F05 spec §2-§3): create a private room, join one by code, answer pending invitations and see the
// last online matches. Nothing joins by itself: an invitation (from a notification, a link or the list) waits for "Unirse".
import { useEffect, useState } from "react";
import { Button, EmptyState, TextField } from "@runly/ui";
import { ArrowLeft, Clock, Mail, Trophy, Users, X } from "lucide-react";
import { runly } from "../../../lib/runly";

const STATE = {
  lobby: ["Sala de espera", true],
  ended: ["Acaban de terminar una partida", true],
  full: ["Sala llena", false],
  playing: ["Partida en curso", false],
};
const REASON = {
  disabled: "El multijugador está desactivado en tu empresa. Un administrador puede activarlo en Ajustes.",
  no_access: "Runly Bump en línea está en vista previa y todavía no tienes acceso.",
  off: "El multijugador no está disponible en esta instancia.",
};
const minutesLeft = (at) => Math.max(1, Math.ceil((at - Date.now()) / 60_000));

function InvitationCard({ inv, highlighted, busy, onJoin, onDecline }) {
  const [label, joinable] = STATE[inv.state] ?? STATE.lobby;
  return (
    <li className={`bump-invite flex flex-col gap-2 rounded-md p-3 ${highlighted ? "bump-invite-on" : ""}`} data-testid="bump-invitation" data-code={inv.code}>
      <div className="flex items-start gap-2">
        <Mail size={18} className="mt-0.5 shrink-0 text-cyan-200" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{inv.fromName} te invitó</p>
          <p className="text-xs text-white/70">
            {label} · {inv.members + inv.bots}/{inv.capacity} · <Clock size={12} className="inline" aria-hidden /> vence en {minutesLeft(inv.expiresAt)} min
            {highlighted && " · desde tu notificación"}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" className="min-h-11" disabled={!joinable || busy} onClick={() => onJoin(inv.code)} data-testid="bump-invitation-join">Unirse</Button>
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => onDecline(inv.code)} data-testid="bump-invitation-decline">Rechazar</Button>
      </div>
      {!joinable && <p className="text-xs text-white/60">{inv.state === "full" ? "Si alguien sale, podrás entrar." : "Podrás entrar cuando termine la partida."}</p>}
    </li>
  );
}

function Recent({ token, userId }) {
  const [items, setItems] = useState(null);
  useEffect(() => { let alive = true; runly.games.history(token).then((r) => { if (alive) setItems(r.items ?? []); }).catch(() => { if (alive) setItems([]); }); return () => { alive = false; }; }, [token]);
  if (!items?.length) return null;
  return (
    <section className="flex flex-col gap-1.5" aria-labelledby="bump-recent-title">
      <h3 id="bump-recent-title" className="text-sm font-semibold text-white/90">Tus últimas partidas en línea</h3>
      <ul className="flex flex-col gap-1">
        {items.slice(0, 3).map((m) => {
          const people = (m.participants ?? []).filter((p) => p.userId && p.userId !== userId).map((p) => p.name);
          const won = m.winnerUserId === userId;
          return (
            <li key={m.id} className="bump-row bg-white/5">
              <Trophy size={14} className={won ? "text-amber-300" : "text-white/40"} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{won ? "Ganaste" : m.winnerUserId ? "Perdiste" : "Sin ganador"}{people.length ? ` con ${people.join(", ")}` : " contra bots"}</span>
              <span className="text-xs text-white/60">{new Date(m.endedAt).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function Together({ access, busy, error, invitations, highlight, token, userId, onCreate, onJoin, onDecline, onBack }) {
  const [code, setCode] = useState("");
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const online = access?.online;
  const linkOnly = highlight && !invitations.some((i) => i.code === highlight);
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-online-entry">
      <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 pb-8 pt-20">
        <header className="flex items-start gap-2">
          <button type="button" className="bump-icon-btn shrink-0" onClick={onBack} aria-label="Volver al menú" data-testid="bump-back"><ArrowLeft size={18} aria-hidden /></button>
          <div>
            <h2 className="text-2xl font-bold">Jugar con compañeros</h2>
            <p className="text-sm text-white/70">Salas privadas con personas de tu empresa. Hasta 8 Bumpies, con bots si faltan jugadores.</p>
          </div>
        </header>
        {error && <p className="rounded-md bg-red-500/15 px-3 py-2 text-sm text-red-100" role="alert" data-testid="bump-online-error">{error}</p>}
        {access && !online ? (
          <EmptyState icon={Users} title="No disponible" description={REASON[access.reason] ?? REASON.off} />
        ) : (
          <>
            {(invitations.length > 0 || linkOnly) && (
              <section className="flex flex-col gap-2" aria-labelledby="bump-inv-title">
                <h3 id="bump-inv-title" className="text-sm font-semibold text-white/90">Invitaciones</h3>
                <ul className="flex flex-col gap-2">
                  {invitations.map((inv) => <InvitationCard key={inv.code} inv={inv} highlighted={inv.code === highlight} busy={busy || !access} onJoin={onJoin} onDecline={onDecline} />)}
                  {linkOnly && (
                    <li className="bump-invite bump-invite-on flex flex-col gap-2 rounded-md p-3" data-testid="bump-invitation-link">
                      <p className="text-sm">Esta invitación ya no está pendiente: puede haber vencido o la sala ya no existe.</p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => onJoin(highlight)} data-testid="bump-invitation-link-join">Intentar entrar</Button>
                        <Button type="button" variant="ghost" className="min-h-11" onClick={() => onDecline(highlight)}><X size={16} aria-hidden /> Descartar</Button>
                      </div>
                    </li>
                  )}
                </ul>
              </section>
            )}
            <Button type="button" className="min-h-12 text-base" onClick={onCreate} disabled={busy || !access} data-testid="bump-room-create"><Users size={18} aria-hidden /> Crear sala</Button>
            <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (clean.length === 8) onJoin(clean); }}>
              <label htmlFor="bump-room-code" className="text-sm font-semibold text-white/90">Código de la sala</label>
              <TextField id="bump-room-code" value={clean} onChange={(e) => setCode(e.target.value)} placeholder="8 letras y números" autoComplete="off" spellCheck={false} data-testid="bump-room-code-input" />
              <Button type="submit" variant="secondary" className="min-h-11" disabled={busy || !access || clean.length !== 8} data-testid="bump-room-join">Entrar</Button>
            </form>
            <Recent token={token} userId={userId} />
          </>
        )}
      </div>
    </div>
  );
}

// A live invitation while the game is open: never switches screens by itself. During a match it waits for the results.
export function InviteBanner({ incoming, onOpen, onDismiss }) {
  return (
    <div className="bump-card dark pointer-events-auto absolute bottom-4 left-1/2 z-30 flex w-[min(92vw,420px)] -translate-x-1/2 items-center gap-3" role="status" aria-live="polite" data-testid="bump-invite-banner">
      <Mail size={20} className="shrink-0 text-cyan-200" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">{incoming.title}</p>
      <Button type="button" className="min-h-11" onClick={onOpen} data-testid="bump-invite-banner-open">Ver</Button>
      <button type="button" className="bump-icon-btn shrink-0" onClick={onDismiss} aria-label="Más tarde"><X size={16} aria-hidden /></button>
    </div>
  );
}
