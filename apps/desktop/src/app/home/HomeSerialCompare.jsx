// Serial comparison of an attached file against Inventory (Home 2.1 Q3). Read
// only: it never changes an item. Results come from the server, limited to the
// items the person can see; a serial outside their areas reads exactly like one
// that does not exist («No encontrado en tus áreas»).
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Download, ExternalLink, Loader2, ScanSearch } from "lucide-react";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  ErrorState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn,
} from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { saveBlob } from "../../modules/runly.inventory/lib/save-blob";
import { RESULT_META } from "../../lib/universal/query/attachments";

const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const ITEM_PATH = (id) => `/app/m/runly.inventory/inventory/${id}`;
const ORDER = ["found", "multiple", "not_found", "duplicate", "empty", "invalid"];
const PAGE = 100;
const TONE = { found: "text-emerald-600 dark:text-emerald-400", multiple: "text-amber-600 dark:text-amber-400", not_found: "text-[hsl(var(--muted-foreground))]" };

// values: [{ row, value }] from the chosen column (or a document's identifiers). sourceLabel names it in the UI.
export function HomeSerialCompare({ values, sourceLabel, rowLabel = "Fila" }) {
  const navigate = useNavigate();
  const { session } = useAuth();
  const token = session?.access_token;
  const [state, setState] = useState({ status: "idle" });
  const [only, setOnly] = useState(null);
  const [page, setPage] = useState(0);
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);
  // A different column or file invalidates a previous comparison.
  useEffect(() => {
    abort.current?.abort();
    setState({ status: "idle" });
    setOnly(null);
  }, [values]);

  async function compare() {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setState({ status: "loading" });
    setPage(0);
    try {
      const result = await runly.home.compareSerials(values, token, ctrl.signal);
      if (!ctrl.signal.aborted) setState({ status: "done", result });
    } catch (err) {
      if (!ctrl.signal.aborted) setState({ status: "error", message: err?.message ?? "No se pudo comparar." });
    }
  }

  async function exportAs(format, category = null) {
    try {
      const { blob, headers } = await runly.home.exportSerials({ values, format, only: category }, token);
      const name = /filename="([^"]+)"/.exec(headers?.get?.("content-disposition") ?? "")?.[1] ?? `comparacion-series.${format}`;
      saveBlob(blob, name);
    } catch (err) {
      toast.error(err?.message ?? "No se pudo exportar.");
    }
  }

  const result = state.result;
  const rows = useMemo(() => (result ? result.rows.filter((r) => !only || r.result === only) : []), [result, only]);
  const shown = rows.slice(page * PAGE, (page + 1) * PAGE);

  if (state.status === "idle" || state.status === "loading") {
    return (
      <Button type="button" onClick={compare} disabled={state.status === "loading" || !values.length} className="gap-2">
        {state.status === "loading" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <ScanSearch size={15} aria-hidden />}
        {state.status === "loading" ? "Comparando..." : `Comparar ${fmt(values.length)} valores con Inventario`}
      </Button>
    );
  }
  if (state.status === "error") return <ErrorState title="No se pudo comparar" description={state.message} showReport={false} onRetry={compare} />;

  return (
    <section aria-label="Resultado de la comparación" className="space-y-4">
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        {fmt(result.total)} valores de {sourceLabel}. Cada fila cuenta en una sola categoría.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {ORDER.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={only === k}
            onClick={() => { setOnly(only === k ? null : k); setPage(0); }}
            className={cn(
              "cursor-pointer rounded-xl p-3 text-left transition-colors duration-150",
              only === k ? "bg-(--brand-primary)/12 ring-1 ring-(--brand-primary)/40" : "fluid-glass hover:bg-[var(--fluid-glass-bg-strong)]",
            )}
          >
            <span className={cn("block text-2xl font-semibold tabular-nums", TONE[k])}>{fmt(result.counts[k])}</span>
            <span className="block text-xs text-[hsl(var(--muted-foreground))]">{RESULT_META[k].label}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="gap-1.5"><Download size={15} aria-hidden /> Exportar</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-60">
            <DropdownMenuLabel>Todas las filas ({fmt(result.total)})</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => exportAs("xlsx")}>Excel (.xlsx)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportAs("csv")}>CSV</DropdownMenuItem>
            {only && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Solo «{RESULT_META[only].label}» ({fmt(result.counts[only])})</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => exportAs("xlsx", only)}>Excel (.xlsx)</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportAs("csv", only)}>CSV</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" size="sm" variant="ghost" onClick={compare}>Volver a comparar</Button>
        {only && <Button type="button" size="sm" variant="ghost" onClick={() => setOnly(null)}>Ver todas</Button>}
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">{rowLabel}</TableHead>
              <TableHead>Valor en el archivo</TableHead>
              <TableHead>Resultado</TableHead>
              <TableHead>Activo</TableHead>
              <TableHead className="hidden md:table-cell">Ubicación</TableHead>
              <TableHead className="hidden md:table-cell">Área</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={`${r.row}-${r.value}`}>
                <TableCell className="tabular-nums">{r.row}</TableCell>
                <TableCell className="max-w-56 truncate font-mono text-xs">{r.value || "—"}</TableCell>
                <TableCell className={TONE[r.result]}>
                  {RESULT_META[r.result].row}{r.result === "duplicate" ? ` (${rowLabel.toLowerCase()} ${r.firstRow})` : ""}
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    {(r.items ?? []).map((it) => (
                      <button key={it.id} type="button" onClick={() => navigate(ITEM_PATH(it.id))} className="flex cursor-pointer items-center gap-1 text-left font-medium text-[hsl(var(--foreground))] underline decoration-[hsl(var(--foreground)/0.3)] underline-offset-[3px] hover:decoration-[hsl(var(--foreground))]">
                        {it.name}{it.assetTag ? ` · ${it.assetTag}` : ""} <ExternalLink size={12} aria-hidden />
                      </button>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">{(r.items ?? []).map((it) => it.location).filter(Boolean).join(", ")}</TableCell>
                <TableCell className="hidden md:table-cell">{(r.items ?? []).map((it) => it.area).filter(Boolean).join(", ")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-[hsl(var(--muted-foreground))]">
          <span>{fmt(page * PAGE + 1)}–{fmt(Math.min(rows.length, (page + 1) * PAGE))} de {fmt(rows.length)}</span>
          <Button type="button" size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
          <Button type="button" size="sm" variant="ghost" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage(page + 1)}>Siguiente</Button>
        </div>
      )}
    </section>
  );
}
