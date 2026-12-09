// Online lobby (F04 spec §6, F05 spec §4): everything shown comes from the server's room message; buttons only send
// commands. People as portrait cards (chosen Bumpy, host, ready, connection), bot places, invitations and their answers,
// the host's match settings, ready and start.
import { useState } from "react";
import { Button, SegmentedControl } from "@runly/ui";
import { Bot, Check, Copy, Crown, LogOut, Play, Send, TriangleAlert, UserPlus, Wifi, WifiOff } from "lucide-react";
import { BOT_LEVELS } from "../../../../../shared/games/bump/bots/levels.js";
import { CHARACTERS } from "../catalog.js";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider";
import { useGlobalPresence } from "../../../providers/RealtimeProvider";
import { runly } from "../../../lib/runly";
import { UserPickerItem } from "../../../modules/runly.chat/components/UserPicker";
import PoseCanvas from "../hud/PoseCanvas.jsx";

const STATUS = {
  connecting: ["Conectando…", "bump-net-wait"],
  open: ["Conectado", "bump-net-ok"],
  reconnecting: ["Reconectando…", "bump-net-wait"],
  offline: ["Sin conexión", "bump-net-bad"],
  closed: ["Sala cerrada", "bump-net-bad"],
};
export const NOTICE = {
  draining: "Mantenimiento programado: no se pueden iniciar partidas nuevas por ahora.",
  busy: "Hay mucha carga en el servidor. Intenta iniciar en unos minutos.",
};
const SKIP = { member: "ya está en la sala", full: "la sala está llena", recent: "ya tenía una invitación reciente", no_access: "no tiene acceso" };

export function ConnectionChip({ status, rtt }) {
  const [text, cls] = STATUS[status] ?? STATUS.connecting;
  const Icon = status === "open" ? Wifi : WifiOff;
  return (
    <div className={`bump-chip whitespace-nowrap ${cls}`} role="status" aria-live="polite" data-testid="bump-net" data-status={status}>
      <Icon size={14} aria-hidden /> <span>{text}</span>
      {status === "open" && Number.isFinite(rtt) && <span className="text-white/60 tabular-nums max-[440px]:hidden">{Math.round(rtt)} ms</span>}
    </div>
  );
}

function InvitePanel({ code, members, invites, onInvite }) {
  // Coworkers who can play now, from the games server (company members with Bump access), online people first.
  const { session } = useAuth();
  const { isUserOnline } = useGlobalPresence();
  const { data, isLoading } = useQuery({
    queryKey: ["bump-invitable"],
    queryFn: () => runly.games.invitable(session?.access_token),
    enabled: Boolean(session?.access_token),
    staleTime: 60_000,
  });
  const people = (data?.items ?? []).map((p) => ({ id: p.userId, displayName: p.name, online: isUserOnline(p.userId) }))
    .sort((a, b) => Number(b.online) - Number(a.online));
  const [picked, setPicked] = useState(() => new Set());
  const [sent, setSent] = useState(null);
  const [sending, setSending] = useState(false);
  const inRoom = new Set(members.map((m) => m.userId));
  const pending = new Set(invites.filter((i) => i.state === "pending").map((i) => i.userId));
  const list = people.filter((p) => !inRoom.has(p.id)).slice(0, 30);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else if (n.size < 7) n.add(id); return n; });
  const send = async () => {
    setSending(true);
    const names = Object.fromEntries(list.map((p) => [p.id, p.displayName]));
    const out = await onInvite([...picked]);
    setSent(out.error ? { error: out.error } : { invited: out.invited, skipped: (out.skipped ?? []).map((s) => `${names[s.userId] ?? "Alguien"}: ${SKIP[s.reason] ?? "no se invitó"}`) });
    setPicked(new Set()); setSending(false);
  };
  return (
    <div className="flex flex-col gap-2 rounded-md bg-white/5 p-2" data-testid="bump-invite">
      {isLoading ? <p className="text-sm text-white/60">Cargando personas…</p> : list.length === 0 ? <p className="text-sm text-white/60">No hay más personas para invitar.</p> : (
        <div className="max-h-56 overflow-y-auto">{list.map((u) => <UserPickerItem key={u.id} user={pending.has(u.id) ? { ...u, online: false, email: "Invitación pendiente" } : { ...u, email: u.online ? "" : "Sin conexión" }} selected={picked.has(u.id)} onToggle={() => toggle(u.id)} />)}</div>
      )}
      <Button type="button" className="min-h-11" disabled={!picked.size || sending} onClick={send} data-testid="bump-invite-send">
        <Send size={16} aria-hidden /> Invitar a la sala {code}
      </Button>
      {sent && (
        <div className="text-xs text-white/75" role="status" data-testid="bump-invite-result">
          {sent.error ?? (sent.invited ? `Invitación enviada a ${sent.invited} ${sent.invited === 1 ? "persona" : "personas"}.` : "No se envió ninguna invitación.")}
          {sent.skipped?.map((s) => <p key={s}>{s}</p>)}
        </div>
      )}
    </div>
  );
}

function MemberCard({ m, host, me, portraits, reduced }) {
  const name = CHARACTERS.find((c) => c.id === m.characterId)?.name;
  const state = !m.connected ? ["Reconectando…", "text-amber-200"] : m.ready ? ["Listo", "text-emerald-300"] : ["Eligiendo", "text-white/60"];
  return (
    <li className={`bump-member flex items-center gap-2 rounded-md p-2 ${me ? "bump-row-me" : ""} ${m.connected ? "" : "opacity-70"}`} data-testid="bump-member" data-ready={m.ready ? "1" : "0"}>
      <PoseCanvas char={portraits[m.characterId]} characterId={m.characterId} clip="idle" size={44} reduced={reduced} label={`${name} de ${m.name}`} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 truncate font-semibold">
          {host && <Crown size={14} className="shrink-0 text-amber-300" aria-label="Anfitrión" />}
          <span className="truncate" title={m.name}>{m.name}{me ? " (tú)" : ""}</span>
        </p>
        <p className="truncate text-xs text-white/65">
          {name}{host ? " · anfitrión" : ""} · <span className={`font-semibold ${state[1]}`}>{state[0]}</span>
        </p>
      </div>
    </li>
  );
}

export function OnlineLobby({ room, me, portraits, reduced, notice, send, onLeave, onInvite }) {
  const [copied, setCopied] = useState(false);
  const [inviting, setInviting] = useState(false);
  const mine = room.members.find((m) => m.userId === me?.userId);
  const host = room.host === me?.userId;
  const humans = room.members.length;
  const allReady = room.members.every((m) => m.ready && m.connected);
  const total = humans + room.bots;
  const capacity = room.capacity ?? 8;
  const blocked = room.notice ?? notice ?? null;
  const invites = room.invites ?? [];
  const botOptions = Array.from({ length: (room.maxBots ?? capacity - humans) + 1 }, (_, i) => ({ value: String(i), label: String(i) }));
  const copy = async () => { try { await navigator.clipboard.writeText(room.code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ } };
  const hostCfg = (patch) => send({ t: "bots", count: room.bots, level: room.level, rounds: room.rounds, ...patch });
  return (
    <div className="bump-setup dark absolute inset-0 flex flex-col" data-testid="bump-lobby" data-room={room.code}>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-6 pt-20">
        <header className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold">Sala privada</h2>
            <p className="text-sm text-white/70"><span className="tabular-nums" data-testid="bump-capacity">{total}/{capacity}</span> participantes · comparte el código con personas de tu empresa.</p>
          </div>
          <button type="button" onClick={copy} className="bump-code flex items-center gap-2 rounded-md px-3 py-2 font-mono text-xl font-bold tracking-widest" aria-label={`Copiar código ${room.code}`} data-testid="bump-room-code">
            {room.code} {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          </button>
        </header>

        {blocked && <p className="flex items-start gap-2 rounded-md bg-amber-400/15 px-3 py-2 text-sm text-amber-100" role="alert" data-testid="bump-lobby-notice"><TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden /> {NOTICE[blocked] ?? blocked}</p>}

        <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" aria-label="Participantes">
          {room.members.map((m) => <MemberCard key={m.userId} m={m} host={m.userId === room.host} me={m.userId === me?.userId} portraits={portraits} reduced={reduced} />)}
          {Array.from({ length: room.bots }, (_, i) => (
            <li key={`bot-${i}`} className="flex items-center gap-2 rounded-md bg-white/5 p-2 text-white/75" data-testid="bump-bot-slot">
              <span className="flex h-11 w-11 items-center justify-center rounded-md bg-white/10"><Bot size={20} aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">Bot · {BOT_LEVELS[room.level]?.label}</span>
                <span className="block truncate text-xs text-white/60">Su Bumpy se elige al iniciar</span>
              </span>
            </li>
          ))}
        </ul>

        {invites.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Invitaciones enviadas">
            {invites.map((i) => (
              <li key={i.userId} className={`rounded-md px-2 py-1 text-xs ${i.state === "declined" ? "bg-red-500/15 text-red-100" : "bg-white/10 text-white/80"}`} data-testid="bump-invited" data-state={i.state}>
                {i.name}: {i.state === "declined" ? "rechazó" : "invitado"}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-white/90">Tu Bumpy</span>
          <div role="radiogroup" aria-label="Tu Bumpy" className="grid grid-cols-5 gap-2">
            {CHARACTERS.map((c) => {
              const on = mine?.characterId === c.id;
              return (
                <button key={c.id} type="button" role="radio" aria-checked={on} data-testid={`bump-online-char-${c.id}`} disabled={mine?.ready} onClick={() => send({ t: "pick", characterId: c.id })} className={`bump-pick flex flex-col items-center gap-1 rounded-md p-1.5 ${on ? "bump-pick-on" : ""}`}>
                  <PoseCanvas char={portraits[c.id]} characterId={c.id} clip="idle" size={48} reduced />
                  <span className="text-xs font-semibold">{c.name}</span>
                </button>
              );
            })}
          </div>
          {mine?.ready && <span className="text-xs text-white/60">Para cambiar de Bumpy, quita “Estoy listo”.</span>}
        </div>

        {host ? (
          <div className="flex flex-col gap-3" data-testid="bump-host-settings">
            <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold text-white/90">Bots</span><SegmentedControl ariaLabel="Bots" options={botOptions} value={String(room.bots)} onChange={(v) => hostCfg({ count: Number(v) })} /></div>
            {room.bots > 0 && <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold text-white/90">Dificultad de los bots</span><SegmentedControl ariaLabel="Dificultad de los bots" options={Object.entries(BOT_LEVELS).map(([value, l]) => ({ value, label: l.label }))} value={room.level} onChange={(v) => hostCfg({ level: v })} /></div>}
            <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold text-white/90">Rondas para ganar</span><SegmentedControl ariaLabel="Rondas para ganar" options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} value={String(room.rounds)} onChange={(v) => hostCfg({ rounds: Number(v) })} /></div>
          </div>
        ) : (
          <p className="text-sm text-white/70">{room.bots} {room.bots === 1 ? "bot" : "bots"}, {room.rounds} {room.rounds === 1 ? "ronda" : "rondas"} para ganar. El anfitrión inicia la partida.</p>
        )}

        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setInviting((v) => !v)} aria-expanded={inviting} data-testid="bump-invite-toggle"><UserPlus size={16} aria-hidden /> Invitar</Button>
        {inviting && <InvitePanel code={room.code} members={room.members} invites={invites} onInvite={onInvite} />}

        <Button type="button" variant="ghost" className="min-h-11" onClick={onLeave} data-testid="bump-room-leave"><LogOut size={16} aria-hidden /> Salir de la sala</Button>
      </div>
      </div>
      {/* F06-P U2: the decisive actions stay docked and reachable whatever the height, orientation or list length. */}
      <div className="bump-dock shrink-0" data-testid="bump-lobby-actions">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-1.5 px-4 pt-3">
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" className="bump-jelly-btn min-h-12" variant={mine?.ready ? "secondary" : "default"} onClick={() => send({ t: "ready", on: !mine?.ready })} data-testid="bump-ready">{mine?.ready ? "Ya no estoy listo" : "Estoy listo"}</Button>
            {host ? (
              <Button type="button" className="bump-jelly-btn min-h-12" disabled={!allReady || total < 2 || !!blocked} onClick={() => send({ t: "start" })} aria-describedby={!blocked && (!allReady || total < 2) ? "bump-start-hint" : undefined} data-testid="bump-start"><Play size={18} aria-hidden /> Iniciar</Button>
            ) : (
              <Button type="button" variant="ghost" className="min-h-12" disabled>Esperando al anfitrión</Button>
            )}
          </div>
          {host && !blocked && (!allReady || total < 2) && <p id="bump-start-hint" className="text-xs text-white/70">{total < 2 ? "Se necesitan al menos 2 participantes: agrega un bot o espera a alguien." : "Todos deben estar listos y conectados."}</p>}
        </div>
      </div>
    </div>
  );
}
