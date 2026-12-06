// Data workspace of an attached sheet (Home 2.2 U5): the columns as the Home understood them (identifier, number, date, text;
// correctable), and questions in Spanish over the rows: count, unique, empty, duplicates, sum, average, min/max, group,
// search, filter, sort. Deterministic (dataset.js + the Home 2.1 chart), no AI. The plan on screen is the context of the
// follow-ups ("agrupa por departamento", then "solo Pendiente"); it dies with the company, person or permissions.
import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button, Input, SelectField, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from "@runly/ui";
import { describe, parseQuestion, run, setColumn } from "../../lib/universal/data/dataset";
import { HomeDataResult } from "./HomeDataResult";

const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const TYPES = [{ value: "id", label: "Identificador" }, { value: "number", label: "Cantidad" }, { value: "date", label: "Fecha" }, { value: "text", label: "Texto" }];
const NUMBER_FORMATS = [{ value: "mx", label: "1,234.50 (coma separa miles)" }, { value: "eu", label: "1.234,50 (punto separa miles)" }];
const DATE_FORMATS = [{ value: "dmy", label: "día/mes/año" }, { value: "mdy", label: "mes/día/año" }];
const START = [["Filas", "cuántas filas hay"]];

export function HomeDataExplorer({ ds, onDataset }) {
  const [text, setText] = useState("");
  const [state, setState] = useState(null); // { plan, chart, title }
  const [message, setMessage] = useState(null);
  // A different sheet, header row or file starts again; the corrections stay in the dataset itself.
  useEffect(() => { setState(null); setMessage(null); }, [ds.name, ds.headers]);

  const result = useMemo(() => (state ? run(ds, state.plan) : null), [ds, state]);
  const columnNames = ds.headers;
  const chips = state?.plan.filters ?? [];

  function apply(parsed) {
    if (parsed.needsGroup) { setMessage("Para graficar, dime por qué columna agrupar (por ejemplo «por departamento»)."); return; }
    setMessage(null);
    setState({ plan: parsed.plan, chart: parsed.chart, title: describe(ds, parsed.plan) });
  }
  function ask(phrase) {
    const q = (phrase ?? text).trim();
    if (!q) return;
    const parsed = parseQuestion(q, ds, state?.plan ?? null);
    if (!parsed) { setMessage("No entendí esa pregunta sobre las columnas de este archivo. Prueba con «cuántos únicos en <columna>», «suma de <columna> por <columna>» o «repetidos en <columna>»."); return; }
    apply(parsed);
    setText("");
  }
  const withPlan = (patch) => setState((s) => { const plan = { ...(s?.plan ?? { op: "rows", filters: [] }), ...patch }; return { plan, chart: s?.chart, title: describe(ds, plan) }; });
  const removeFilter = (i) => setState((s) => { const plan = { ...s.plan, filters: s.plan.filters.filter((_, k) => k !== i) }; return { ...s, plan, title: describe(ds, plan) }; });
  const drill = (g) => {
    if (!g || state?.plan.by == null) return;
    const f = g.label === "(vacío)" ? { col: state.plan.by, mode: "empty" } : { col: state.plan.by, mode: "eq", value: g.label };
    const plan = { ...state.plan, op: "rows", filters: [...state.plan.filters.filter((x) => x.col !== f.col), f] };
    delete plan.by; delete plan.measure;
    setState({ plan, title: describe(ds, plan) });
  };

  const ambiguous = ds.columns.filter((c) => c.ambiguous && !c.confirmed);
  const lossyCols = ds.columns.filter((c) => c.lossy > 0);
  return (
    <div className="space-y-5">
      {ds.truncated && (
        <p role="status" className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
          Solo se leyeron las primeras {fmt(ds.rows.length)} filas de este archivo. Las cuentas, sumas y promedios son de esas filas y no del archivo completo.
        </p>
      )}
      {lossyCols.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Columnas con dígitos perdidos en el archivo original: {lossyCols.map((c) => `«${c.name}» (${fmt(c.lossy)})`).join(", ")}. Runly no puede recuperarlos.
        </p>
      )}

      <details className="rounded-xl border border-[hsl(var(--border))]" open={ambiguous.length > 0 || undefined}>
        <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Columnas · {fmt(ds.columns.length)} {ambiguous.length ? `· ${ambiguous.length} por confirmar` : ""}</summary>
        <div className="overflow-x-auto px-1 pb-2">
          <Table>
            <TableHeader><TableRow><TableHead>Columna</TableHead><TableHead>Tipo</TableHead><TableHead>Formato</TableHead><TableHead className="text-right">Vacíos</TableHead></TableRow></TableHeader>
            <TableBody>
              {ds.columns.slice(0, 50).map((c) => (
                <TableRow key={c.index}>
                  <TableCell className="max-w-48 truncate font-medium">{c.name}</TableCell>
                  <TableCell className="min-w-40">
                    <label htmlFor={`type-${c.index}`} className="sr-only">Tipo de {c.name}</label>
                    <SelectField id={`type-${c.index}`} value={c.type} onValueChange={(v) => onDataset(setColumn(ds, c.index, { type: v }))} options={TYPES} />
                  </TableCell>
                  <TableCell className="min-w-56">
                    {c.type === "number" && <><label htmlFor={`fmt-${c.index}`} className="sr-only">Formato numérico de {c.name}</label><SelectField id={`fmt-${c.index}`} value={c.format ?? undefined} placeholder={c.ambiguous && !c.confirmed ? "Confirma el formato" : "Automático"} onValueChange={(v) => onDataset(setColumn(ds, c.index, { format: v }))} options={NUMBER_FORMATS} /></>}
                    {c.type === "date" && <><label htmlFor={`fmt-${c.index}`} className="sr-only">Formato de fecha de {c.name}</label><SelectField id={`fmt-${c.index}`} value={c.format ?? undefined} placeholder={c.ambiguous && !c.confirmed ? "Confirma el orden" : "Automático"} onValueChange={(v) => onDataset(setColumn(ds, c.index, { format: v }))} options={DATE_FORMATS} /></>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(ds.rows.filter((r) => !r[c.index]).length)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="px-2 pt-2 text-xs text-[hsl(var(--muted-foreground))]">Los identificadores conservan sus ceros y todos sus dígitos y no se suman. Los importes y fechas ambiguos no se calculan hasta que confirmes su formato.</p>
        </div>
      </details>

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(); }} role="search">
        <Input aria-label="Pregunta sobre los datos" value={text} onChange={(e) => setText(e.target.value)} placeholder={state ? "Sigue con: «solo Pendiente», «agrupa por…», «ordena por…»" : "Pregunta: «suma de monto por departamento», «repetidos en folio»"} className="min-w-0 flex-1" />
        <Button type="submit" className="shrink-0 gap-2"><Search size={15} aria-hidden /> Preguntar</Button>
      </form>
      <div className="flex flex-wrap gap-2" aria-label="Atajos">
        {START.map(([label, phrase]) => <Button key={label} type="button" variant="outline" size="sm" onClick={() => ask(phrase)}>{label}</Button>)}
        <Button type="button" variant="outline" size="sm" onClick={() => withPlan({ op: "rows" })}>Ver filas</Button>
        {state && <Button type="button" variant="ghost" size="sm" onClick={() => { setState(null); setMessage(null); }}>Empezar de nuevo</Button>}
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">Columnas: {columnNames.slice(0, 12).join(" · ")}{columnNames.length > 12 ? "…" : ""}</p>

      {message && <p role="status" className="text-sm text-[hsl(var(--muted-foreground))]">{message}</p>}
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Filtros activos">
          {chips.map((f, i) => (
            <li key={`${f.col}-${i}`} className={cn("fluid-glass flex items-center gap-1 rounded-full py-1 pl-3 pr-1 text-sm")}>
              {ds.headers[f.col]}{f.mode === "empty" ? " vacío" : ` = ${f.value}`}
              <button type="button" aria-label={`Quitar filtro ${ds.headers[f.col]}`} onClick={() => removeFilter(i)} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)]"><X size={13} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      {result && <HomeDataResult ds={ds} plan={state.plan} result={result} title={state.title} chart={state.chart} onDrill={drill} />}
    </div>
  );
}
