// A document reconciliation kept in the MirAI conversation (block v4). The card stores only the reference: every page is read again
// from the server, which revalidates the reader's access to each source file, Inventory and Purchases, so an old conversation never
// shows a result whose sources the person can no longer open. Statuses, differences and candidates are computed by Runly, not the model.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button, DataTable, EmptyState, ErrorState, SearchInput, SegmentedControl, Skeleton, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, cn } from "@runly/ui";
import { saveBlob } from "../../runly.inventory/lib/save-blob";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";

const VIEWS = [["full", "Todas", null], ["matches", "Coincidencias", (s) => s.exact + s.normalized], ["differences", "Diferencias", (s) => s.difference], ["missing", "Faltantes", (s) => s.missing],
  ["extra", "Sobrantes", (s) => s.extra], ["duplicates", "Duplicados", (s) => s.duplicate]];
const TONE = { Coincide: "text-emerald-700 dark:text-emerald-300", "Coincide (normalizado)": "text-emerald-700 dark:text-emerald-300", Diferencia: "text-amber-700 dark:text-amber-300", Faltante: "text-red-700 dark:text-red-300",
  Sobrante: "text-sky-700 dark:text-sky-300", Duplicado: "text-violet-700 dark:text-violet-300" };
const REASON = { lookalike: "caracteres parecidos", "one-edit": "un carácter de diferencia" };
const LINKS = { inventory_item: (id) => `/app/m/runly.inventory/inventory/${id}`, purchase_order: (id) => `/app/m/runly.purchases/purchases/orders/${id}` };
const show = (v) => (v && typeof v === "object" ? Object.values(v).filter(Boolean).slice(0, 3).join(" · ") : v ?? "");

export function ReconciliationCard({ block }) {
  const { session } = useAuth(), { activeCompanyId } = useActiveCompany();
  const [view, setView] = useState(block.view ?? "full"), [q, setQ] = useState(""), [offset, setOffset] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { setOffset(0); }, [view, q]);
  const token = session?.access_token, limit = 10;
  const query = useQuery({
    queryKey: ["mirai-reconciliation", activeCompanyId, block.conversationId, block.alias, view, q, offset],
    queryFn: ({ signal }) => runly.home.documentResult(block.conversationId, block.alias, { view, q, offset, limit }, token, signal),
    enabled: Boolean(token && activeCompanyId && block.conversationId), staleTime: 0, retry: false, placeholderData: (prev) => prev,
  });
  async function download(format) {
    setBusy(true);
    try { const { blob, headers } = await runly.home.documentExport(block.conversationId, block.alias, { view, format }, token); saveBlob(blob, /filename="([^"]+)"/.exec(headers.get("Content-Disposition") ?? "")?.[1] ?? `reconciliacion.${format}`); toast.success("Exportación generada."); }
    catch (e) { toast.error(e?.message ?? "No se pudo exportar."); } finally { setBusy(false); }
  }
  if (query.isError && !query.data) return <ErrorState title="Resultado no disponible" description={query.error?.message || "Ya no tienes acceso a las fuentes de esta comparación."} onRetry={() => query.refetch()} showReport={false} />;
  if (!query.data) return <div aria-busy="true" className="space-y-2 p-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-20 w-full" /></div>;
  const data = query.data.data ?? query.data, s = data.summary;
  const columns = [
    { accessorKey: "estado", header: "Estado", cell: ({ row }) => <span className={cn("font-medium", TONE[row.original.estado])}>{row.original.estado}</span> },
    { accessorKey: "clave", header: "Clave", cell: ({ row }) => <span className="font-mono text-xs break-all">{(row.original.key ?? []).join(" / ")}</span> },
    { accessorKey: "esperado", header: "Esperado", cell: ({ row }) => <span className="text-xs">{show(row.original.expected)}</span> },
    { accessorKey: "observado", header: "Observado", cell: ({ row }) => <span className="text-xs">{show(row.original.observed)}</span> },
    { accessorKey: "detalle", header: "Detalle", cell: ({ row }) => { const r = row.original; return <div className="space-y-0.5 text-xs">
      {r.diffs?.map((d, i) => <p key={i}>{d.field}: {d.expected} → {d.observed}{d.delta ? ` (dif. ${d.delta})` : ""}{d.reason ? ` · no comparable (${d.reason === "unit_mismatch" ? "unidades distintas" : "monedas distintas"})` : ""}{d.accepted ? " · aceptada" : ""}</p>)}
      {r.candidates?.map((c, i) => <p key={`c${i}`} className="text-[hsl(var(--muted-foreground))]">Por revisar: {c.value} ({REASON[c.reason]}), no es coincidencia</p>)}
      {r.entities?.map((e, i) => LINKS[e.entityType] && <a key={`e${i}`} href={LINKS[e.entityType](e.recordId)} className="font-medium text-(--brand-primary) underline-offset-2 hover:underline">Abrir registro</a>)}
      <p className="text-[hsl(var(--muted-foreground))]">{r.refs?.join(" · ")}</p></div>; } },
  ];
  return (
    <section aria-label={data.title} className="fluid-glass w-full min-w-0 space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="min-w-0 text-sm font-semibold">{data.title}</h4>
        <span className="text-xs text-[hsl(var(--muted-foreground))]">{s.expectedRows} esperadas · {s.observedRows} observadas</span>
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{data.sources.map((x) => x.name).join(" ↔ ")}{data.sources.find((x) => x.scopeNote) ? ` · ${data.sources.find((x) => x.scopeNote).scopeNote}` : ""}</p>
      <SegmentedControl ariaLabel="Filtrar filas" value={view} onChange={setView} size="sm" options={VIEWS.map(([value, label, count]) => ({ value, label: count ? `${label} (${count(s)})` : label }))} />
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} placeholder="Buscar en la clave o los valores" />
      {data.rows.length ? <DataTable columns={columns} data={data.rows} manualPagination showPagination={false} showToolbar={false} mobileCards pageSize={limit} stateKey={`recon:${block.alias}:${view}`} />
        : <EmptyState title="Sin filas en esta vista" variant="compact" />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={offset === 0 || query.isFetching} onClick={() => setOffset(Math.max(0, offset - limit))}>Anterior</Button>
        <span className="text-xs tabular-nums">{data.total ? `${offset + 1}–${Math.min(offset + limit, data.total)} de ${data.total}` : "0"}</span>
        <Button variant="outline" size="sm" disabled={data.nextOffset == null || query.isFetching} onClick={() => setOffset(data.nextOffset)}>Siguiente</Button>
        <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="sm" disabled={busy}>Exportar</Button></DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem onSelect={() => download("xlsx")}>Excel (.xlsx), conserva ceros</DropdownMenuItem><DropdownMenuItem onSelect={() => download("csv")}>CSV (.csv)</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">Solo análisis: no se modificó ningún registro. {Object.keys(s.totalsByUnit ?? {}).length > 1 ? "Las cantidades de unidades distintas no se suman." : ""}</p>
    </section>
  );
}
