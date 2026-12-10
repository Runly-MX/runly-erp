// Runly Bump statistics (F05 spec §5). Online numbers come from server results only; solo games against bots are the
// record kept on this device and are labelled so (they are never ranked). The leaderboard exists only when the company
// enabled it, and lists only people who chose to appear.
import { useCallback, useEffect, useState } from "react";
import { EmptyState, SegmentedControl, SwitchField } from "@runly/ui";
import { ArrowLeft, Trophy } from "lucide-react";
import { runly } from "../../../lib/runly";
import { decorUrl } from "../brand.js";

// Brand Assets Pack decoration for the empty leaderboard (falls back to the trophy icon without the file).
const ISLAND = decorUrl("island-green-small");
const IslandArt = () => <img src={ISLAND} alt="" aria-hidden className="h-auto w-11" decoding="async" />;

const PERIODS = [{ value: "week", label: "Semana" }, { value: "month", label: "Mes" }, { value: "all", label: "Histórico" }];

function Numbers({ title, data, note }) {
  const cells = [["Partidas", data.played], ["Ganadas", data.won], ["Rondas ganadas", data.roundsWon], ["Abandonos", data.forfeits]].filter(([, v]) => v !== undefined);
  return (
    <section className="flex flex-col gap-1.5" aria-label={title}>
      <h3 className="text-sm font-semibold text-white/90">{title}</h3>
      <dl className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {cells.map(([k, v]) => <div key={k} className="rounded-md bg-white/5 p-2"><dt className="text-xs text-white/65">{k}</dt><dd className="text-xl font-bold tabular-nums">{v ?? 0}</dd></div>)}
      </dl>
      {note && <p className="text-xs text-white/55">{note}</p>}
    </section>
  );
}

export default function Stats({ token, device, onBack }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [period, setPeriod] = useState("week");
  const [board, setBoard] = useState(null);
  const load = useCallback(() => runly.games.stats(token).then(setStats).catch(() => setError("No se pudieron cargar tus estadísticas en línea.")), [token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!stats?.leaderboards) return undefined;
    let alive = true;
    setBoard(null);
    runly.games.leaderboard(period, token).then((r) => { if (alive) setBoard(r.items ?? []); }).catch(() => { if (alive) setBoard([]); });
    return () => { alive = false; };
  }, [stats?.leaderboards, stats?.optIn, period, token]);
  const setOptIn = async (on) => { setStats((s) => ({ ...s, optIn: on })); try { await runly.games.setLeaderboardOptIn(on, token); } catch { load(); } };
  return (
    <div className="bump-setup dark absolute inset-0 overflow-y-auto" data-testid="bump-stats">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-8 pt-20">
        <header className="flex items-start gap-2">
          <button type="button" className="bump-icon-btn shrink-0" onClick={onBack} aria-label="Volver al menú" data-testid="bump-back"><ArrowLeft size={18} aria-hidden /></button>
          <div><h2 className="text-2xl font-bold">Estadísticas</h2><p className="text-sm text-white/70">Tus partidas y, si tu empresa lo activa, la clasificación.</p></div>
        </header>
        {error && <p className="rounded-md bg-red-500/15 px-3 py-2 text-sm text-red-100" role="alert">{error}</p>}
        {stats && <Numbers title="En línea con compañeros" data={stats.multiplayer} note="Partidas con al menos dos personas, decididas por el servidor." />}
        {stats && stats.withBots.played > 0 && <Numbers title="En línea solo con bots" data={stats.withBots} />}
        <Numbers title="Solo contra bots (este dispositivo)" data={{ played: device.played ?? 0, won: device.wins ?? 0 }} note="Se guardan solo en este dispositivo y no cuentan para la clasificación." />
        {stats && (stats.leaderboards ? (
          <section className="flex flex-col gap-2" aria-labelledby="bump-board-title" data-testid="bump-leaderboard">
            <h3 id="bump-board-title" className="text-sm font-semibold text-white/90">Clasificación de la empresa</h3>
            <SwitchField id="bump-optin" label="Aparecer en la clasificación" description="Tus compañeros verán tu nombre y tus victorias. Puedes salir cuando quieras." checked={!!stats.optIn} onChange={setOptIn} touchTarget />
            <SegmentedControl ariaLabel="Periodo" options={PERIODS} value={period} onChange={setPeriod} />
            {board === null ? <p className="text-sm text-white/60">Cargando…</p> : board.length === 0 ? (
              <EmptyState icon={ISLAND ? IslandArt : Trophy} title="Sin partidas en este periodo" description="Cuentan las partidas con al menos dos personas que eligieron aparecer." />
            ) : (
              <ol className="flex flex-col gap-1" aria-label="Clasificación">
                {board.map((r) => (
                  <li key={r.userId} className="bump-row bg-white/5" data-testid="bump-board-row">
                    <span className="w-7 text-right font-bold tabular-nums">{r.rank}.º</span>
                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                    <span className="tabular-nums">{r.won} {r.won === 1 ? "victoria" : "victorias"}</span>
                    <span className="w-24 text-right text-xs tabular-nums text-white/60">{r.roundsWon} rondas · {r.played} jug.</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        ) : <p className="text-xs text-white/60">La clasificación está desactivada en tu empresa.</p>)}
      </div>
    </div>
  );
}
