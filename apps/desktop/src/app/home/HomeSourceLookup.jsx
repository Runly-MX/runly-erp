// Looks the values of a column up in the sources the person may search (Home 2.2 U5): the same permission-gated federated
// search of the Ctrl+K palette, never anything the person cannot already open. Limited (at most 20 distinct values, 3
// results each) and explicit: nothing is queried until the person confirms how many searches will be made.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Search } from "lucide-react";
import { Button, SelectField } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { lookupValues } from "../../lib/universal/data/context";

const MAX_VALUES = 20;
const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);

export function HomeSourceLookup({ ds, defaultCol = 0 }) {
  const navigate = useNavigate();
  const { session } = useAuth();
  const token = session?.access_token;
  const [col, setCol] = useState(defaultCol);
  const [phase, setPhase] = useState("idle"); // idle | confirm | running | done
  const [rows, setRows] = useState([]);
  const abort = useRef(null);
  const { values, more } = useMemo(() => lookupValues(ds, col, MAX_VALUES), [ds, col]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { abort.current?.abort(); setPhase("idle"); setRows([]); }, [ds, col]);

  async function start() {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase("running");
    setRows([]);
    const queue = [...values];
    const work = async () => {
      for (let v = queue.shift(); v !== undefined && !ctrl.signal.aborted; v = queue.shift()) {
        let entry;
        try {
          const res = await runly.search.global(v, { limit: 3, signal: ctrl.signal }, token);
          entry = { value: v, groups: (res?.groups ?? []).map((g) => ({ label: g.label, total: g.total, items: g.items.slice(0, 3) })) };
        } catch (err) {
          if (ctrl.signal.aborted) return;
          entry = { value: v, error: err?.message ?? "No se pudo buscar." };
        }
        setRows((s) => [...s, entry]);
      }
    };
    await Promise.all([work(), work()]);
    if (!ctrl.signal.aborted) setPhase("done");
  }

  const found = rows.filter((r) => r.groups?.length).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-[hsl(var(--muted-foreground))]">Busca los valores de una columna en lo que tú puedes ver en Runly (inventario, contactos, compras, archivos…). Solo lee; nada se cambia.</p>
      <SelectField label="Columna a buscar" value={String(col)} onValueChange={(v) => setCol(Number(v))} options={ds.headers.map((h, i) => ({ value: String(i), label: h }))} />
      {!values.length ? <p className="text-sm">Esa columna no tiene valores.</p> : phase === "idle" ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" className="gap-2" onClick={() => setPhase("confirm")}><Search size={15} aria-hidden /> Buscar en Runly</Button>
          {more > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Solo se buscan los primeros {MAX_VALUES} valores distintos; hay {fmt(more)} más.</p>}
        </div>
      ) : phase === "confirm" ? (
        <div className="space-y-2 rounded-xl bg-[hsl(var(--muted)/0.5)] p-3" role="alertdialog" aria-label="Confirmar búsqueda">
          <p className="text-sm">Se harán <strong>{fmt(values.length)}</strong> búsquedas, una por valor de «{ds.headers[col]}», con tus permisos. {more > 0 ? `Quedan ${fmt(more)} valores fuera del límite de ${MAX_VALUES}.` : ""}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={start}>Confirmar y buscar</Button>
            <Button type="button" variant="ghost" onClick={() => setPhase("idle")}>Cancelar</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3" aria-live="polite" data-testid="lookup-results">
          <p className="flex items-center gap-2 text-sm">
            {phase === "running" && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {phase === "running" ? `Buscando… ${fmt(rows.length)} de ${fmt(values.length)}` : `${fmt(found)} de ${fmt(values.length)} valores aparecen en Runly`}
            {phase === "running" && <Button type="button" variant="ghost" size="sm" onClick={() => { abort.current?.abort(); setPhase("done"); }}>Detener</Button>}
          </p>
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.value} className="rounded-xl border border-[hsl(var(--border))] p-3">
                <p className="font-mono text-xs font-medium">{r.value}</p>
                {r.error ? <p className="text-sm text-[hsl(var(--destructive))]">{r.error}</p> : !r.groups.length ? <p className="text-sm text-[hsl(var(--muted-foreground))]">No aparece en lo que puedes ver.</p> : (
                  <ul className="mt-1 space-y-1">
                    {r.groups.flatMap((g) => g.items.map((it) => (
                      <li key={`${g.label}-${it.id}`} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="text-xs text-[hsl(var(--muted-foreground))]">{g.label}</span>
                        {it.target ? <button type="button" className="cursor-pointer text-left font-medium underline-offset-2 hover:underline" onClick={() => navigate(it.target)}>{it.title}</button> : <span className="font-medium">{it.title}</span>}
                        {it.subtitle && <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">{it.subtitle}</span>}
                      </li>
                    )))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
