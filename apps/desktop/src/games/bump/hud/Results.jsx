// Match results over the arena: standings (round wins, then placement points; equal = shared place), the winner's
// victory pose, rematch with the same settings, back to setup, exit.
import { useEffect, useRef } from "react";
import { Button } from "@runly/ui";
import { LayoutGrid, RotateCcw, Settings2 } from "lucide-react";
import Badge from "./Badge.jsx";
import PoseCanvas from "./PoseCanvas.jsx";

export default function Results({ result, participants, art, reduced, onRematch, onSetup, onExit }) {
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, []);
  const winner = result.winner;
  const title = winner === null ? "¡Empate!" : winner === 0 ? "¡Ganaste la partida!" : `Gana ${participants[winner].name}`;
  return (
    <section className="bump-overlay bump-safe absolute inset-0 flex items-center justify-center p-3" aria-labelledby="bump-results-title" data-testid="bump-results">
      <div className={`bump-card dark flex max-h-full w-full max-w-md flex-col ${reduced ? "" : "bump-pop"}`}>
        <div className="flex shrink-0 items-center gap-3">
          {winner !== null && <PoseCanvas char={art.chars[participants[winner].characterId]} characterId={participants[winner].characterId} clip="victory" size={72} reduced={reduced} label={`${participants[winner].name} celebra`} />}
          <div>
            <h2 id="bump-results-title" className="text-xl font-bold">{title}</h2>
            <p className="text-sm text-white/70">{winner === null ? "Nadie se impuso al terminar las rondas: comparten el primer lugar." : "Último Bumpy en pie."}</p>
          </div>
        </div>
        <ol className="mt-3 flex min-h-0 flex-col gap-1 overflow-y-auto" aria-label="Clasificación final">
          {result.standings.map((r) => (
            <li key={r.slot} className={`bump-row ${r.slot === 0 ? "bump-row-me" : ""}`}>
              <span className="w-7 text-right font-bold tabular-nums">{r.place}.º</span>
              <Badge slot={r.slot} size={22} />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="tabular-nums text-white/80">{r.wins} {r.wins === 1 ? "ronda" : "rondas"}</span>
              <span className="w-14 text-right tabular-nums text-white/60">{r.points} pts</span>
            </li>
          ))}
        </ol>
        <div className="mt-3 grid shrink-0 grid-cols-3 gap-2">
          <Button ref={first} type="button" className="min-h-11" onClick={onRematch} data-testid="bump-rematch"><RotateCcw size={16} aria-hidden /> Revancha</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onSetup} data-testid="bump-to-setup"><Settings2 size={16} aria-hidden /> Configurar</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onExit}><LayoutGrid size={16} aria-hidden /> Salir</Button>
        </div>
      </div>
    </section>
  );
}
