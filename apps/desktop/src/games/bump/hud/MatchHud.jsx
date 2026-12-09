// In-match HUD over the canvas: round, who is still standing, round wins per participant, countdown, sudden death and the
// round result strip. Reads the hud object only (match.js hudOf); never touches the sim.
import Badge from "./Badge.jsx";
import PoseCanvas from "./PoseCanvas.jsx";

function Pips({ wins, of }) {
  return (
    <span className="flex gap-0.5" aria-hidden>
      {Array.from({ length: of }, (_, i) => <span key={i} className={`bump-pip ${i < wins ? "bump-pip-on" : ""}`} />)}
    </span>
  );
}

export function Scoreboard({ hud, participants }) {
  return (
    <ol className="bump-score flex flex-wrap items-center gap-1.5" aria-label="Marcador de la partida" data-testid="bump-score">
      {participants.map((p, slot) => (
        <li key={slot} className={`bump-score-item ${hud.out[slot] ? "bump-score-out" : ""}`} aria-label={`${p.name}: ${hud.wins[slot]} ${hud.wins[slot] === 1 ? "ronda ganada" : "rondas ganadas"}${hud.out[slot] ? ", eliminado" : ""}`}>
          <Badge slot={slot} size={24} dim={hud.out[slot]} />
          <Pips wins={hud.wins[slot]} of={hud.roundsToWin} />
        </li>
      ))}
    </ol>
  );
}

function roundText(hud, participants, me) {
  const r = hud.lastRound;
  if (!r) return "";
  if (r.winner === null) return r.reason === "cap" ? `Ronda ${r.round}: empate por tiempo` : `Ronda ${r.round}: empate, cayeron a la vez`;
  return r.winner === me ? `Ronda ${r.round}: ¡ganaste!` : `Ronda ${r.round}: gana ${participants[r.winner].name}`;
}

export function RoundBanner({ hud, participants, art, reduced, me = 0 }) {
  const r = hud.lastRound;
  if (hud.phase !== "roundEnd" || !r) return null;
  const order = participants.map((p, slot) => ({ ...p, slot, place: r.placements[slot] })).sort((a, b) => a.place - b.place || a.slot - b.slot);
  return (
    <div className="bump-banner pointer-events-none absolute inset-x-0 flex justify-center px-3" data-testid="bump-round-banner">
      <div className={`bump-card ${reduced ? "" : "bump-pop"}`} role="status">
        <p className="text-center text-base font-bold">{roundText(hud, participants, me)}</p>
        <ol className="mt-2 flex flex-wrap justify-center gap-2" aria-label="Posiciones de la ronda">
          {order.map((p) => (
            <li key={p.slot} className="flex flex-col items-center text-[11px]" aria-label={`${p.place}.º ${p.name}`}>
              <PoseCanvas char={art.chars[p.characterId]} characterId={p.characterId} clip={p.slot === r.winner ? "victory" : p.place === 1 ? "idle" : "defeat"} size={participants.length > 5 ? 40 : 52} reduced={reduced} />
              <span className="flex items-center gap-1"><Badge slot={p.slot} size={16} />{p.place}.º</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function Countdown({ hud, reduced }) {
  if (hud.phase === "countdown") {
    return (
      <div className="bump-center pointer-events-none absolute inset-0 flex flex-col items-center justify-center" data-testid="bump-countdown">
        <p className="bump-round-label">Ronda {hud.round}</p>
        <p key={hud.countdown} className={`bump-count ${reduced ? "" : "bump-pop"}`} role="status" aria-live="assertive">{hud.countdown}</p>
      </div>
    );
  }
  if (hud.go) return <div className="bump-center pointer-events-none absolute inset-0 flex items-center justify-center"><p className={`bump-count ${reduced ? "" : "bump-pop"}`} role="status">¡Ya!</p></div>;
  return null;
}

export function StatusChip({ hud }) {
  return (
    <div className="bump-chip whitespace-nowrap" data-testid="bump-status">
      <span className="font-semibold">Ronda {hud.round}</span>
      <span className="text-white/75">{hud.standing} de {hud.total} en pie</span>
      {hud.sudden && <span className="bump-sudden" role="status">Muerte súbita</span>}
    </div>
  );
}
