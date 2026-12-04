// Home 2.1 results surface: the answer to a deterministic query (number, groups,
// list), its filters as removable chips, chart/table, drill-down, exports and the
// PDF report. Loaded on demand. The plan is the only state; every number comes
// from POST /home/query (server-side permissions and area scope). No AI.
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { motion } from "motion/react";
import { ArrowLeft, ChevronLeft, ChevronRight, ClipboardCopy, Download, ExternalLink, FileText, Loader2, Package, Sparkles, X } from "lucide-react";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, ErrorState, SegmentedControl, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn,
} from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { runly } from "../../lib/runly";
import { saveBlob } from "../../modules/runly.inventory/lib/save-blob";
import { DIMENSIONS, describePlan } from "../../lib/universal/query/grammar";
import { drillPlan, presentationFor, resultToTsv, withoutChip } from "../../lib/universal/query/results";
import { fadeRise } from "../../lib/motion";

const HomeResultChart = lazy(() => import("./HomeResultChart"));
const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const ITEM_PATH = (id) => `/app/m/runly.inventory/inventory/${id}`;
const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(1)}%` : "0%");
const fetchable = (plan) => {
  const { present: _present, ...rest } = plan;
  return rest;
};

function Pill({ active, onClick, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "min-h-9 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors duration-150",
        active ? "bg-(--brand-primary) text-white" : "fluid-glass text-[hsl(var(--foreground))] hover:bg-[var(--fluid-glass-bg-strong)]",
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function Clarify({ data, onResolve, onMirai }) {
  const [picks, setPicks] = useState({});
  const ready = data.ambiguities.every((a) => picks[a.term]);
  const reason = { several: "coincide con más de un catálogo", similar: "no existe tal cual; ¿quisiste decir…?", "one-per-filter": "solo se admite un valor por filtro" };
  return (
    <div className="space-y-4">
      <p className="text-sm text-[hsl(var(--foreground))]">Antes de consultar, aclara lo siguiente:</p>
      {data.ambiguities.map((a) => (
        <div key={a.term} className="space-y-2">
          <p className="text-sm"><span className="font-semibold">«{a.term}»</span> <span className="text-[hsl(var(--muted-foreground))]">{reason[a.reason]}</span></p>
          <div className="flex flex-wrap gap-2">
            {a.options.map((o) => (
              <Pill key={`${o.filterKey}:${o.id}`} active={picks[a.term]?.id === o.id} onClick={() => setPicks((p) => ({ ...p, [a.term]: o }))}>
                {o.dimension}: {o.label}
              </Pill>
            ))}
          </div>
        </div>
      ))}
      {data.unmatched.length > 0 && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          No encuentro {data.unmatched.map((w) => `«${w}»`).join(", ")} en tus marcas, tipos, modelos, ubicaciones ni áreas. Si continúas, no se usará como filtro.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!ready} onClick={() => onResolve(Object.fromEntries(Object.values(picks).map((o) => [o.filterKey, o.id])))}>
          {data.unmatched.length ? `Continuar sin ${data.unmatched.map((w) => `«${w}»`).join(", ")}` : "Consultar"}
        </Button>
        {onMirai && <Button type="button" variant="outline" className="gap-1.5" onClick={onMirai}><Sparkles size={14} aria-hidden /> Preguntar a MirAI</Button>}
      </div>
    </div>
  );
}

function GroupTable({ result, onDrill }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{result.dimensionLabel}</TableHead>
            <TableHead className="text-right">{result.kind === "series" ? "Altas" : "Activos"}</TableHead>
            {result.kind !== "series" && <TableHead className="text-right">% del total</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.groups.map((g) => (
            <TableRow key={String(g.key)}>
              <TableCell>
                {onDrill(g, true) ? (
                  <button type="button" className="cursor-pointer text-left font-medium text-(--brand-primary) hover:underline" onClick={() => onDrill(g)}>{g.label}</button>
                ) : <span className="font-medium">{g.label}</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmt(g.count)}</TableCell>
              {result.kind !== "series" && <TableCell className="text-right tabular-nums text-[hsl(var(--muted-foreground))]">{pct(g.count, result.total)}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ListTable({ result, onOpen }) {
  if (!result.rows.length) return <EmptyState icon={Package} title="Sin activos" description="Ningún activo que puedas ver cumple estos filtros." />;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {["Activo", "Número de activo", "Número de serie", "Marca", "Tipo", "Ubicación", "Estado"].map((h) => <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell><button type="button" className="cursor-pointer text-left font-medium text-(--brand-primary) hover:underline" onClick={() => onOpen(r.id)}>{r.name}</button></TableCell>
              <TableCell className="font-mono text-xs">{r.assetTag ?? "—"}</TableCell>
              <TableCell className="font-mono text-xs">{r.serialNumber ?? "—"}</TableCell>
              <TableCell>{r.brand ?? "—"}</TableCell>
              <TableCell>{r.category ?? "—"}</TableCell>
              <TableCell>{r.location ?? "—"}</TableCell>
              <TableCell className="whitespace-nowrap">{r.status}{r.adminStatus && r.adminStatus !== "Alta" ? ` · ${r.adminStatus}` : ""}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// work: { plan, text, steps, action, format, needsDimension }
export function HomeQueryWorkspace({ work, onChange, onClose, onMirai }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const plan = work.plan;
  const request = useMemo(() => fetchable(plan), [plan]);
  const q = useQuery({
    queryKey: ["home-query", activeCompanyId, request],
    queryFn: ({ signal }) => runly.home.query(request, token, signal),
    enabled: Boolean(token && activeCompanyId) && !work.needsDimension,
    staleTime: 30_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const data = q.data;
  const ok = data?.status === "ok" ? data : null;
  const [busy, setBusy] = useState(null);

  // Resolved words become ids in the plan (continuations build on them); the cache is seeded, so no second request.
  useEffect(() => {
    if (!ok || !plan.terms?.length || q.isPlaceholderData) return;
    const next = { ...ok.plan, ...(plan.present ? { present: plan.present } : {}) };
    queryClient.setQueryData(["home-query", activeCompanyId, fetchable(next)], ok);
    onChange({ ...work, plan: next });
  }, [ok, plan, q.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = describePlan(ok ? { ...ok.plan, terms: plan.terms } : plan);
  async function download(format, target) {
    setBusy(`${target}:${format}`);
    try {
      const { blob, headers } = await runly.home.exportQuery({ plan: fetchable(ok?.plan ?? plan), format, target, title }, token);
      const name = /filename="([^"]+)"/.exec(headers.get("Content-Disposition") ?? "")?.[1] ?? `consulta.${format}`;
      saveBlob(blob, name);
      toast.success(format === "pdf" ? "Informe descargado." : target === "records" ? `${headers.get("X-Export-Count") ?? ""} activos exportados.`.trim() : "Tabla exportada.");
    } catch (err) {
      toast.error(err?.message ?? "No se pudo exportar.");
    } finally {
      setBusy(null);
    }
  }

  // "Exportar a Excel" / "Informe" typed in the composer run once the result is on screen.
  const actionDone = useRef(null);
  useEffect(() => {
    if (!ok || !work.action || q.isPlaceholderData || actionDone.current === work) return;
    actionDone.current = work;
    if (work.action === "report") download("pdf", "table");
    else download(work.format ?? "xlsx", ok.result.kind === "list" ? "records" : "table");
    onChange({ ...work, action: null });
  }, [ok, work, q.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPlan = (next, extra = {}) => onChange({ ...work, plan: next, needsDimension: false, action: null, ...extra });
  const result = ok?.result;
  const presentation = presentationFor(plan, result);
  const drill = (g, check = false) => {
    const next = result ? drillPlan(ok.plan, result, g) : null;
    if (check) return Boolean(next);
    if (next) setPlan(next, { steps: [...(work.steps ?? []), `ver ${g.label}`] });
    return undefined;
  };
  const canPage = result && (result.kind === "list" || result.kind === "groups") && (result.page > 1 || result.more);
  const opValue = plan.op === "duplicates" ? "duplicates" : plan.op;

  return (
    <motion.section variants={fadeRise} initial="hidden" animate="show" aria-labelledby="home-query-title" className="fluid-glass mt-4 w-full rounded-[1.75rem] p-4 text-left md:p-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]"><Package size={13} aria-hidden /> Consulta · Inventario</p>
          <h2 id="home-query-title" className="mt-1 text-balance text-xl font-semibold tracking-[-0.02em] text-[hsl(var(--foreground))] md:text-2xl">{title}</h2>
          {work.steps?.length > 0 && <p className="mt-1 truncate text-xs text-[hsl(var(--muted-foreground))]">{work.steps.map((s) => `«${s}»`).join(" → ")}</p>}
        </div>
        <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Inicio</Button>
      </div>

      {ok?.chips?.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Filtros activos">
          {ok.chips.map((chip) => (
            <span key={chip.key} className="fluid-pill flex h-8 items-center gap-1 rounded-full pl-3 pr-1 text-xs font-medium">
              {chip.label}
              <button type="button" aria-label={`Quitar filtro ${chip.label}`} onClick={() => setPlan(withoutChip(ok.plan, chip))} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)]"><X size={12} aria-hidden /></button>
            </span>
          ))}
        </div>
      )}

      {plan.op !== "duplicates" && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            ariaLabel="Tipo de resultado"
            value={opValue}
            onChange={(op) => setPlan({ ...plan, op, ...(op === "group" ? { groupBy: plan.groupBy ?? "category" } : {}), page: 1 })}
            options={[{ value: "count", label: "Total" }, { value: "group", label: "Agrupar" }, { value: "list", label: "Lista" }]}
          />
          {plan.op === "group" && result?.kind !== "number" && (
            <SegmentedControl
              size="sm"
              ariaLabel="Presentación"
              value={presentation.mode}
              onChange={(present) => onChange({ ...work, plan: { ...plan, present } })}
              options={result?.kind === "series"
                ? [{ value: "line", label: "Líneas" }, { value: "bar", label: "Barras" }, { value: "table", label: "Tabla" }]
                : [{ value: "bar", label: "Gráfica" }, { value: "pie", label: "Circular" }, { value: "table", label: "Tabla" }]}
            />
          )}
        </div>
      )}
      {(plan.op === "group" || work.needsDimension) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Agrupar por">
          <span className="mr-1 text-xs text-[hsl(var(--muted-foreground))]">{work.needsDimension ? "¿Por qué quieres agruparlo?" : "Por"}</span>
          {Object.entries(DIMENSIONS).map(([key, label]) => (
            <Pill key={key} active={!work.needsDimension && plan.groupBy === key} onClick={() => setPlan({ ...plan, op: "group", groupBy: key, page: 1 })}>{label}</Pill>
          ))}
        </div>
      )}

      <div className="mt-5 min-h-24" aria-live="polite" aria-busy={q.isFetching}>
        {work.needsDimension ? null
          : q.isError ? <ErrorState className="py-6" title="No se pudo consultar" description={q.error?.message} showReport={false} onRetry={() => q.refetch()} />
            : !data ? <div className="space-y-3"><Skeleton className="h-12 w-40" /><Skeleton className="h-40 w-full" /></div>
              : data.status === "needs_input" ? (
                <Clarify
                  key={JSON.stringify(data.ambiguities) + data.unmatched.join()}
                  data={data}
                  onResolve={(ids) => setPlan({ ...data.plan, filters: { ...data.plan.filters, ...ids }, ...(plan.present ? { present: plan.present } : {}) })}
                  onMirai={onMirai ? () => onMirai(work.text) : null}
                />
              ) : (
                <div className={cn("transition-opacity duration-150", q.isPlaceholderData && "opacity-50")}>
                  {result.kind === "number" && (
                    <div>
                      <p className="text-5xl font-semibold tracking-[-0.03em] tabular-nums text-[hsl(var(--foreground))] md:text-6xl">{fmt(result.total)}</p>
                      <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">{result.total === 1 ? "activo" : "activos"} que puedes ver con estos filtros</p>
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {["brand", "category", "location", "status"].map((d) => <Pill key={d} active={false} onClick={() => setPlan({ ...plan, op: "group", groupBy: d, page: 1 })}>Por {DIMENSIONS[d].toLowerCase()}</Pill>)}
                        <Pill active={false} onClick={() => setPlan({ ...plan, op: "list", page: 1 })}>Ver la lista</Pill>
                      </div>
                    </div>
                  )}
                  {result.kind !== "number" && (
                    <p className="mb-3 text-sm text-[hsl(var(--muted-foreground))]">
                      {result.duplicates
                        ? (result.groups.length ? `${fmt(result.groups.length)}${result.more ? "+" : ""} identificadores repetidos entre los activos que puedes ver.` : "No hay identificadores repetidos entre los activos que puedes ver.")
                        : result.kind === "list" ? `${fmt(result.total)} activos · página ${result.page}`
                          : `${fmt(result.total)} activos en ${fmt(result.groupTotal)}${result.groupTotalCapped ? "+" : ""} ${result.groupTotal === 1 ? "grupo" : "grupos"}${result.more ? ` · se muestran ${result.groups.length}, hay más grupos` : ""}`}
                    </p>
                  )}
                  {result.kind === "list" && <ListTable result={result} onOpen={(id) => navigate(ITEM_PATH(id))} />}
                  {(result.kind === "groups" || result.kind === "series") && (
                    ["bar", "pie", "line"].includes(presentation.mode) && result.groups.length ? (
                      <>
                        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                          <HomeResultChart mode={presentation.mode} groups={result.groups} onSelect={(g) => drill(g)} label={`${title}. ${result.groups.slice(0, 8).map((g) => `${g.label}: ${g.count}`).join("; ")}`} />
                        </Suspense>
                        {presentation.note && <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">{presentation.note}</p>}
                        <div className="sr-only focus-within:not-sr-only focus-within:mt-4"><GroupTable result={result} onDrill={drill} /></div>
                      </>
                    ) : result.groups.length ? <GroupTable result={result} onDrill={drill} />
                      : !result.duplicates && <EmptyState icon={Package} title="Sin activos" description="Ningún activo que puedas ver cumple estos filtros." />
                  )}
                  {canPage && (
                    <div className="mt-3 flex items-center justify-end gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={result.page <= 1} onClick={() => onChange({ ...work, plan: { ...plan, page: result.page - 1 } })}><ChevronLeft size={14} aria-hidden /> Anteriores</Button>
                      <Button type="button" variant="outline" size="sm" disabled={!result.more} onClick={() => onChange({ ...work, plan: { ...plan, page: result.page + 1 } })}>Siguientes <ChevronRight size={14} aria-hidden /></Button>
                    </div>
                  )}
                </div>
              )}
      </div>

      {ok && (
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border)/0.6)] pt-4">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" className="gap-1.5" disabled={Boolean(busy)}>
                {busy && !busy.endsWith("pdf") ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />} Exportar
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-64">
              {result.kind !== "list" && (
                <>
                  <DropdownMenuLabel>Este resultado ({result.kind === "number" ? "total" : "agrupación"})</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => download("xlsx", "table")}>Excel (.xlsx)</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => download("csv", "table")}>CSV</DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuLabel>Activos individuales ({fmt(result.total)})</DropdownMenuLabel>
              <DropdownMenuItem disabled={result.duplicates} onSelect={() => download("xlsx", "records")}>Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem disabled={result.duplicates} onSelect={() => download("csv", "records")}>CSV</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={Boolean(busy)} onClick={() => download("pdf", "table")}>
            {busy?.endsWith("pdf") ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <FileText size={14} aria-hidden />} Informe PDF
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => navigator.clipboard?.writeText(resultToTsv(result)).then(() => toast.success("Resultado copiado."), () => toast.error("No se pudo copiar."))}>
            <ClipboardCopy size={14} aria-hidden /> Copiar
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => navigate("/app/m/runly.inventory/inventory")}>
            <ExternalLink size={14} aria-hidden /> Abrir Inventario
          </Button>
          <p className="ml-auto text-xs text-[hsl(var(--muted-foreground))]">Fuente: Inventario · solo activos que puedes ver{ok.plan.filters?.adminStatus ? "" : " · sin bajas"}</p>
        </div>
      )}
    </motion.section>
  );
}

export default HomeQueryWorkspace;
