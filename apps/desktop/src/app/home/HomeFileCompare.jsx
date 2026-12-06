// Comparison of two attached sheets by the columns the person picks (Home 2.2 U5): rows in both, only in this file, only in
// the other, repeated keys and differences in the fields that share a name. Read only, in the browser, over the rows each
// file was read with (a truncated file says so and the result is not presented as complete).
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Button, Checkbox, SelectField, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@runly/ui";
import { buildDataset, compareDatasets, toCsv } from "../../lib/universal/data/dataset";
import { withHeader } from "../../lib/universal/query/attachments";
import { normalizeText } from "../../lib/commandPalette";
import { saveBlob } from "../../modules/runly.inventory/lib/save-blob";

const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const NONE = "none";
const datasetOf = (name, raw) => {
  const sheet = withHeader(raw, raw.headerRow);
  return buildDataset({ name, headers: sheet.headers, rows: sheet.rows, truncated: raw.truncated, lossy: raw.lossy });
};
const colOptions = (ds) => ds.headers.map((h, i) => ({ value: String(i), label: h }));
const KINDS = [
  ["matches", "En ambos"], ["different", "Con diferencias"], ["onlyA", "Solo en este archivo"], ["onlyB", "Solo en el otro"], ["duplicates", "Claves repetidas"],
];

// ds: the dataset on screen (this file). others: [{ id, name, data }] attached files already read.
export function HomeFileCompare({ ds, others }) {
  const sheets = others.filter((o) => o.data?.kind === "sheet" && o.data.sheets.some((s) => s.rows.length));
  const [fileId, setFileId] = useState(sheets[0]?.id ?? null);
  const other = sheets.find((o) => o.id === fileId);
  const [sheetIdx, setSheetIdx] = useState(0);
  const B = useMemo(() => {
    const raw = other?.data.sheets[sheetIdx] ?? other?.data.sheets.find((s) => s.rows.length);
    return raw ? datasetOf(`${other.name} · ${raw.name}`, raw) : null;
  }, [other, sheetIdx]);
  const [keyA, setKeyA] = useState(0);
  const [keyB, setKeyB] = useState(0);
  const [key2A, setKey2A] = useState(NONE);
  const [key2B, setKey2B] = useState(NONE);
  const [picked, setPicked] = useState({});
  const [view, setView] = useState("matches");
  const [run, setRun] = useState(null);

  // Fields to compare: columns that share a name in both files, apart from the keys.
  const pairs = useMemo(() => {
    if (!B) return [];
    const used = new Set([keyA, key2A === NONE ? -1 : Number(key2A)]);
    const usedB = new Set([keyB, key2B === NONE ? -1 : Number(key2B)]);
    return ds.headers.flatMap((h, a) => {
      const b = B.headers.findIndex((x, i) => normalizeText(x) === normalizeText(h) && !usedB.has(i));
      return b >= 0 && !used.has(a) ? [{ a, b, label: h }] : [];
    });
  }, [ds, B, keyA, keyB, key2A, key2B]);

  if (!sheets.length) return <p className="text-sm text-[hsl(var(--muted-foreground))]">Adjunta y procesa otro archivo de Excel o CSV para compararlo con este.</p>;

  function compare() {
    const keysA = [keyA, ...(key2A === NONE ? [] : [Number(key2A)])];
    const keysB = [keyB, ...(key2B === NONE ? [] : [Number(key2B)])];
    const fields = pairs.filter((p) => picked[`${p.a}-${p.b}`]);
    setRun({ result: compareDatasets(ds, B, { keysA, keysB, fields }), fields, keysA, keysB });
    setView("matches");
  }
  const r = run?.result;
  const cell = (d, i, c) => d.rows[i][c] ?? "";
  const list = !r ? [] : view === "matches" ? r.matches.map((m) => ({ a: m.rowA, b: m.rowB })) : view === "different" ? r.different.map((m) => ({ a: m.rowA, b: m.rowB, diffs: m.diffs }))
    : view === "onlyA" ? r.onlyA.map((a) => ({ a })) : view === "onlyB" ? r.onlyB.map((b) => ({ b })) : [...r.duplicatesA.map((rows) => ({ a: rows[0], dupA: rows })), ...r.duplicatesB.map((rows) => ({ b: rows[0], dupB: rows }))];
  const counts = r ? { matches: r.matches.length, different: r.different.length, onlyA: r.onlyA.length, onlyB: r.onlyB.length, duplicates: r.duplicatesA.length + r.duplicatesB.length } : {};

  function exportCsv() {
    const header = ["Resultado", "Clave", "Fila este archivo", "Fila otro archivo", "Campo", "Valor este archivo", "Valor otro archivo"];
    const lines = [];
    const add = (label, rows, side) => rows.forEach((i) => lines.push([label, (side === "a" ? run.keysA.map((c) => cell(ds, i, c)) : run.keysB.map((c) => cell(B, i, c))).join(" / "), side === "a" ? ds.rowNumbers[i] : "", side === "b" ? B.rowNumbers[i] : "", "", "", ""]));
    r.matches.forEach((m) => { const key = run.keysA.map((c) => cell(ds, m.rowA, c)).join(" / "); if (!m.diffs.length) lines.push(["En ambos", key, ds.rowNumbers[m.rowA], B.rowNumbers[m.rowB], "", "", ""]); m.diffs.forEach((d) => lines.push(["Con diferencias", key, ds.rowNumbers[m.rowA], B.rowNumbers[m.rowB], ds.headers[d.a], d.valueA, d.valueB])); });
    add("Solo en este archivo", r.onlyA, "a");
    add("Solo en el otro", r.onlyB, "b");
    saveBlob(new Blob([toCsv(header, lines)], { type: "text/csv;charset=utf-8" }), "comparacion-archivos.csv");
    toast.success("Comparación exportada.");
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Comparar con" value={String(fileId)} onValueChange={(v) => { setFileId(v); setSheetIdx(0); setRun(null); }} options={sheets.map((o) => ({ value: String(o.id), label: o.name }))} />
        {other && other.data.sheets.length > 1 && <SelectField label="Hoja del otro archivo" value={String(sheetIdx)} onValueChange={(v) => { setSheetIdx(Number(v)); setRun(null); }} options={other.data.sheets.map((s, i) => ({ value: String(i), label: s.name }))} />}
        <SelectField label="Clave en este archivo" value={String(keyA)} onValueChange={(v) => { setKeyA(Number(v)); setRun(null); }} options={colOptions(ds)} />
        <SelectField label="Clave en el otro archivo" value={String(keyB)} onValueChange={(v) => { setKeyB(Number(v)); setRun(null); }} options={B ? colOptions(B) : []} />
        <SelectField label="Segunda clave, este archivo (opcional)" value={key2A} onValueChange={(v) => { setKey2A(v); setRun(null); }} options={[{ value: NONE, label: "Ninguna" }, ...colOptions(ds)]} />
        <SelectField label="Segunda clave, otro archivo (opcional)" value={key2B} onValueChange={(v) => { setKey2B(v); setRun(null); }} options={[{ value: NONE, label: "Ninguna" }, ...(B ? colOptions(B) : [])]} />
      </div>
      {pairs.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Campos a comparar (columnas con el mismo nombre)</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {pairs.map((p) => <label key={`${p.a}-${p.b}`} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={Boolean(picked[`${p.a}-${p.b}`])} onCheckedChange={(v) => { setPicked((s) => ({ ...s, [`${p.a}-${p.b}`]: Boolean(v) })); setRun(null); }} />{p.label}</label>)}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={compare} disabled={!B}>Comparar</Button>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">Los valores se comparan sin distinguir mayúsculas ni espacios de más. No se cambia nada.</p>
      </div>

      {r && (
        <div className="space-y-3" data-testid="file-compare">
          {!r.complete && <p role="status" className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">Al menos uno de los archivos tiene más filas de las que se leyeron: lo que aparece como «solo en uno» podría estar en las filas no leídas.</p>}
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{fmt(r.totals.a)} filas contra {fmt(r.totals.b)} filas{r.emptyA.length + r.emptyB.length ? ` · ${fmt(r.emptyA.length + r.emptyB.length)} filas sin clave no se compararon` : ""}.</p>
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Resultado de la comparación">
            {KINDS.map(([k, label]) => <Button key={k} type="button" role="tab" aria-selected={view === k} variant={view === k ? "default" : "outline"} size="sm" onClick={() => setView(k)}>{label} · {fmt(counts[k])}</Button>)}
            <Button type="button" variant="ghost" size="sm" className="ml-auto gap-1.5" onClick={exportCsv}><Download size={14} aria-hidden /> CSV</Button>
          </div>
          {list.length === 0 ? <p className="text-sm">Nada en esta categoría.</p> : (
            <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))]">
              <Table>
                <TableHeader><TableRow><TableHead>Clave</TableHead><TableHead>Fila aquí</TableHead><TableHead>Fila allá</TableHead>{view === "different" && <TableHead>Diferencias</TableHead>}{view === "duplicates" && <TableHead>Filas repetidas</TableHead>}</TableRow></TableHeader>
                <TableBody>
                  {list.slice(0, 100).map((x, n) => (
                    <TableRow key={n}>
                      <TableCell className="font-mono text-xs">{x.a != null ? run.keysA.map((c) => cell(ds, x.a, c)).join(" / ") : run.keysB.map((c) => cell(B, x.b, c)).join(" / ")}</TableCell>
                      <TableCell className="tabular-nums">{x.a != null ? ds.rowNumbers[x.a] : "—"}</TableCell>
                      <TableCell className="tabular-nums">{x.b != null ? B.rowNumbers[x.b] : "—"}</TableCell>
                      {view === "different" && <TableCell>{x.diffs.map((d) => `${ds.headers[d.a]}: «${d.valueA}» ≠ «${d.valueB}»`).join(" · ")}</TableCell>}
                      {view === "duplicates" && <TableCell className="tabular-nums">{(x.dupA ?? x.dupB).map((i) => (x.dupA ? ds : B).rowNumbers[i]).join(", ")} {x.dupA ? "(este archivo)" : "(el otro)"}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {list.length > 100 && <p className="text-xs text-[hsl(var(--muted-foreground))]">Se muestran 100 de {fmt(list.length)}; el CSV incluye todo.</p>}
        </div>
      )}
    </div>
  );
}
