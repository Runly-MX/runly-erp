// A result of the data workspace (U5): a number, a table of rows or a grouping with the Home 2.1 chart. Everything shown
// is the text of the file; what was and was not read is said above the figures.
import { Suspense, lazy } from "react";
import { toast } from "sonner";
import { ClipboardCopy, Download } from "lucide-react";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from "@runly/ui";
import { MEASURE_LABEL, columnLabel, resultTable, scopeNote, toCsv } from "../../lib/universal/data/dataset";
import { presentationFor } from "../../lib/universal/query/results";
import { saveBlob } from "../../modules/runly.inventory/lib/save-blob";

const HomeResultChart = lazy(() => import("./HomeResultChart"));
const fmt = (v) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(v ?? 0);
const TAB = String.fromCharCode(9);
const NL = String.fromCharCode(10);

function Rows({ ds, rows, rowNumbers = true }) {
  const cols = ds.headers.slice(0, 8);
  return (
    <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))]">
      <Table>
        <TableHeader>
          <TableRow>
            {rowNumbers && <TableHead className="w-14">Fila</TableHead>}
            {cols.map((h, i) => <TableHead key={i}>{h}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((i) => (
            <TableRow key={i}>
              {rowNumbers && <TableCell className="tabular-nums text-[hsl(var(--muted-foreground))]">{ds.rowNumbers[i]}</TableCell>}
              {cols.map((_, c) => <TableCell key={c} className={cn("max-w-48 truncate", ds.columns[c].type === "id" && "font-mono text-xs")}>{ds.rows[i][c]}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function HomeDataResult({ ds, plan, result, title, chart, onDrill }) {
  const note = scopeNote(ds, result);
  const table = result.kind === "blocked" || result.kind === "count" ? null : resultTable(ds, result);

  function copy() {
    const t = table ?? { header: ["Resultado"], rows: [[result.value]] };
    navigator.clipboard.writeText([t.header, ...t.rows].map((r) => r.join(TAB)).join(NL)).then(() => toast.success("Copiado."), () => toast.error("No se pudo copiar."));
  }
  function exportCsv() {
    const t = table ?? { header: ["Resultado"], rows: [[result.value]] };
    saveBlob(new Blob([toCsv(t.header, t.rows)], { type: "text/csv;charset=utf-8" }), `${ds.name.replace(/\.[a-z0-9]+$/i, "")}-resultado.csv`);
  }

  if (result.kind === "blocked") return <p role="alert" className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">{result.reason}</p>;

  const mode = result.kind === "group" ? presentationFor({ present: chart ?? plan.present }, { kind: "group", groups: result.groups, more: result.more }) : null;
  return (
    <div className="space-y-3" data-testid="data-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={copy}><ClipboardCopy size={14} aria-hidden /> Copiar</Button>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={exportCsv}><Download size={14} aria-hidden /> CSV</Button>
        </div>
      </div>
      {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}

      {(result.kind === "count" || (result.kind === "number")) && (
        <p className="text-4xl font-semibold tabular-nums">
          {result.value == null ? "Sin valores" : result.text ? (result.shown ?? result.value) : fmt(result.value)}
          <span className="ml-2 text-sm font-normal text-[hsl(var(--muted-foreground))]">
            {result.kind === "count" ? `de ${fmt(result.total)} filas` : `${MEASURE_LABEL[result.measure]} · ${fmt(result.used)} valores usados de ${fmt(result.matched)} filas`}
          </span>
        </p>
      )}
      {result.kind === "unique" && (
        <>
          <p className="text-4xl font-semibold tabular-nums">{fmt(result.value)}<span className="ml-2 text-sm font-normal text-[hsl(var(--muted-foreground))]">valores distintos en {fmt(result.matched)} filas</span></p>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">{result.values.slice(0, 12).map((v) => <li key={v.value} className="flex justify-between gap-3 rounded-lg px-2 py-1 hover:bg-[hsl(var(--foreground)/0.05)]"><span className="truncate">{v.value}</span><span className="tabular-nums text-[hsl(var(--muted-foreground))]">{fmt(v.count)}</span></li>)}</ul>
        </>
      )}
      {result.kind === "empty" && (
        <>
          <p className="text-4xl font-semibold tabular-nums">{fmt(result.value)}<span className="ml-2 text-sm font-normal text-[hsl(var(--muted-foreground))]">celdas vacías en {fmt(result.matched)} filas</span></p>
          {result.rows.length > 0 && <Rows ds={ds} rows={result.rows.slice(0, 20)} />}
        </>
      )}
      {result.kind === "duplicates" && (
        result.value === 0 ? <p className="text-sm">No hay valores repetidos en «{columnLabel(ds, result.col)}».</p> : (
          <>
            <p className="text-sm">{fmt(result.value)} valores aparecen más de una vez ({fmt(result.extra)} filas de más).</p>
            <ul className="space-y-1 text-sm">
              {result.groups.slice(0, 15).map((g) => (
                <li key={g.value} className="flex flex-wrap gap-x-3 rounded-lg px-2 py-1 hover:bg-[hsl(var(--foreground)/0.05)]">
                  <span className="font-mono text-xs font-medium">{g.value}</span>
                  <span className="tabular-nums text-[hsl(var(--muted-foreground))]">{g.rows.length} veces · filas {g.rows.slice(0, 8).map((i) => ds.rowNumbers[i]).join(", ")}{g.rows.length > 8 ? "…" : ""}</span>
                </li>
              ))}
            </ul>
          </>
        )
      )}
      {result.kind === "rows" && (
        <>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{result.matched === result.total ? `${fmt(result.total)} filas` : `${fmt(result.matched)} de ${fmt(result.total)} filas coinciden`}{result.shown < result.matched ? ` · se muestran ${fmt(result.shown)}` : ""}</p>
          {result.rows.length ? <Rows ds={ds} rows={result.rows} /> : <p className="text-sm">Ninguna fila coincide.</p>}
        </>
      )}
      {result.kind === "group" && (
        <>
          {mode.note && <p className="text-xs text-[hsl(var(--muted-foreground))]">{mode.note}</p>}
          {mode.mode === "table" ? (
            <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))]">
              <Table>
                <TableHeader><TableRow>{table.header.map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {result.groups.slice(0, 100).map((g) => (
                    <TableRow key={g.key} className="cursor-pointer" onClick={() => onDrill?.(g)}>
                      <TableCell>{g.label}</TableCell><TableCell className="tabular-nums">{fmt(g.count)}</TableCell>
                      {result.measure !== "count" && <TableCell className="tabular-nums">{fmt(g.value)}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <Suspense fallback={<p className="text-sm text-[hsl(var(--muted-foreground))]">Preparando la gráfica...</p>}>
              <HomeResultChart mode={mode.mode} groups={result.groups.map((g) => ({ key: g.key, label: g.label, count: g.value }))} onSelect={(g) => onDrill?.(result.groups.find((x) => x.key === g.key))} label={title} series={result.measure === "count" ? "Filas" : MEASURE_LABEL[result.measure]} decimals={result.measure !== "count"} />
            </Suspense>
          )}
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Toca un grupo para quedarte solo con esas filas.</p>
        </>
      )}
    </div>
  );
}
