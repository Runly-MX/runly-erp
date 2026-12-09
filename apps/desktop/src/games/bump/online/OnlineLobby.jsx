// Online lobby (F04 spec §6): create a private room or join one by its code, then choose a Bumpy, get ready, and the host
// sets bots and rounds and starts. Everything shown comes from the server's room message; buttons only send commands.
import { useState } from "react";
import { Button, SegmentedControl, TextField } from "@runly/ui";
import { Check, Copy, LogOut, Play, Send, UserPlus, Users, Wifi, WifiOff } from "lucide-react";
import { BOT_LEVELS } from "../../../../../shared/games/bump/bots/levels.js";
import { CHARACTERS } from "../catalog.js";
import { useCompanyPeople } from "../../../modules/runly.chat/hooks/useCompanyPeople";
import { UserPickerItem } from "../../../modules/runly.chat/components/UserPicker";
import PoseCanvas from "../hud/PoseCanvas.jsx";
import Badge from "../hud/Badge.jsx";

const STATUS = {
  connecting: ["Conectando…", "bump-net-wait"],
  open: ["Conectado", "bump-net-ok"],
  reconnecting: ["Reconectando…", "bump-net-wait"],
  offline: ["Sin conexión", "bump-net-bad"],
  closed: ["Sala cerrada", "bump-net-bad"],
};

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

export function OnlineEntry({ onCreate, onJoin, busy, error, onBack }) {
  const [code, setCode] = useState("");
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-online-entry">
      <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 pb-8 pt-20">
        <header>
          <h2 className="text-2xl font-bold">Jugar en línea</h2>
          <p className="text-sm text-white/70">Salas privadas con personas de tu empresa. Hasta 8 Bumpies, con bots si faltan jugadores.</p>
        </header>
        <Button type="button" className="min-h-12 text-base" onClick={onCreate} disabled={busy} data-testid="bump-room-create"><Users size={18} aria-hidden /> Crear sala</Button>
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (clean.length === 8) onJoin(clean); }}>
          <label htmlFor="bump-room-code" className="text-sm font-semibold text-white/90">Código de la sala</label>
          <TextField id="bump-room-code" value={clean} onChange={(e) => setCode(e.target.value)} placeholder="8 letras y números" autoComplete="off" spellCheck={false} data-testid="bump-room-code-input" />
          <Button type="submit" variant="secondary" className="min-h-11" disabled={busy || clean.length !== 8} data-testid="bump-room-join">Entrar</Button>
        </form>
        {error && <p className="rounded-md bg-red-500/15 px-3 py-2 text-sm text-red-100" role="alert" data-testid="bump-online-error">{error}</p>}
        <Button type="button" variant="ghost" className="min-h-11" onClick={onBack}>Volver a un jugador</Button>
      </div>
    </div>
  );
}

function InvitePanel({ code, members, onInvite }) {
  const { people, isLoading } = useCompanyPeople();
  const [picked, setPicked] = useState(() => new Set());
  const [sent, setSent] = useState(null);
  const inRoom = new Set(members.map((m) => m.userId));
  const list = people.filter((p) => !inRoom.has(p.id)).slice(0, 30);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else if (n.size < 7) n.add(id); return n; });
  return (
    <div className="flex flex-col gap-2 rounded-md bg-white/5 p-2" data-testid="bump-invite">
      {isLoading ? <p className="text-sm text-white/60">Cargando personas…</p> : list.length === 0 ? <p className="text-sm text-white/60">No hay más personas para invitar.</p> : (
        <div className="max-h-56 overflow-y-auto">{list.map((u) => <UserPickerItem key={u.id} user={u} selected={picked.has(u.id)} onToggle={() => toggle(u.id)} />)}</div>
      )}
      <Button type="button" className="min-h-11" disabled={!picked.size} onClick={async () => { const n = await onInvite([...picked]); setSent(n); setPicked(new Set()); }}>
        <Send size={16} aria-hidden /> Invitar a la sala {code}
      </Button>
      {sent !== null && <p className="text-xs text-white/70" role="status">{sent ? `Invitación enviada a ${sent} ${sent === 1 ? "persona" : "personas"}.` : "No se envió ninguna invitación."}</p>}
    </div>
  );
}

export function OnlineLobby({ room, me, portraits, send, onLeave, onInvite }) {
  const [copied, setCopied] = useState(false);
  const [inviting, setInviting] = useState(false);
  const mine = room.members.find((m) => m.userId === me?.userId);
  const host = room.host === me?.userId;
  const humans = room.members.length;
  const allReady = room.members.every((m) => m.ready && m.connected);
  const total = humans + room.bots;
  const botOptions = Array.from({ length: 8 - humans }, (_, i) => ({ value: String(i), label: String(i) }));
  const copy = async () => { try { await navigator.clipboard.writeText(room.code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ } };
  const hostCfg = (patch) => send({ t: "bots", count: room.bots, level: room.level, rounds: room.rounds, ...patch });
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-lobby" data-room={room.code}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-8 pt-20">
        <header className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold">Sala privada</h2>
            <p className="text-sm text-white/70">Comparte el código con personas de tu empresa.</p>
          </div>
          <button type="button" onClick={copy} className="bump-code flex items-center gap-2 rounded-md px-3 py-2 font-mono text-xl font-bold tracking-widest" aria-label={`Copiar código ${room.code}`} data-testid="bump-room-code">
            {room.code} {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          </button>
        </header>

        <ul className="flex flex-col gap-1" aria-label="Personas en la sala">
          {room.members.map((m, i) => (
            <li key={m.userId} className={`bump-row ${m.userId === me?.userId ? "bump-row-me" : ""}`} data-testid="bump-member">
              <Badge slot={i} size={22} dim={!m.connected} />
              <span className="min-w-0 flex-1 truncate">{m.name}{m.userId === room.host ? " · anfitrión" : ""}</span>
              <span className="text-xs text-white/70">{CHARACTERS.find((c) => c.id === m.characterId)?.name}</span>
              <span className={`text-xs font-semibold ${m.ready ? "text-emerald-300" : "text-white/50"}`}>{!m.connected ? "Desconectado" : m.ready ? "Listo" : "Eligiendo"}</span>
            </li>
          ))}
          {room.bots > 0 && <li className="bump-row text-white/70">+ {room.bots} {room.bots === 1 ? "bot" : "bots"} ({BOT_LEVELS[room.level]?.label})</li>}
        </ul>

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

        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setInviting((v) => !v)} aria-expanded={inviting}><UserPlus size={16} aria-hidden /> Invitar</Button>
        {inviting && <InvitePanel code={room.code} members={room.members} onInvite={onInvite} />}

        <div className="grid grid-cols-2 gap-2">
          <Button type="button" className="min-h-12" variant={mine?.ready ? "secondary" : "default"} onClick={() => send({ t: "ready", on: !mine?.ready })} data-testid="bump-ready">{mine?.ready ? "Ya no estoy listo" : "Estoy listo"}</Button>
          {host ? (
            <Button type="button" className="min-h-12" disabled={!allReady || total < 2} onClick={() => send({ t: "start" })} data-testid="bump-start"><Play size={18} aria-hidden /> Iniciar</Button>
          ) : (
            <Button type="button" variant="ghost" className="min-h-12" disabled>Esperando al anfitrión</Button>
          )}
        </div>
        {host && (!allReady || total < 2) && <p className="text-xs text-white/60">{total < 2 ? "Se necesitan al menos 2 participantes: agrega un bot o espera a alguien." : "Todos deben estar listos y conectados."}</p>}
        <Button type="button" variant="ghost" className="min-h-11" onClick={onLeave} data-testid="bump-room-leave"><LogOut size={16} aria-hidden /> Salir de la sala</Button>
      </div>
    </div>
  );
}
