// Home 2.1 results surface: the answer to a deterministic query (number, groups,
// list) of any declared source, its filters as removable chips, chart/table,
// drill-down, exports, the PDF report and a note draft. Loaded on demand. The plan
// is the only state; every number comes from POST /home/query (server-side
// permissions and scopes); labels come from the source declaration. No AI.
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { motion } from "motion/react";
import { ArrowLeft, Calendar, ChevronLeft, ChevronRight, ClipboardCopy, Copy, CornerUpLeft, Download, ExternalLink, FileText, Image as ImageIcon, Loader2, MoreHorizontal, NotebookPen, Package, ShoppingCart, Sparkles, SquareCheck, Truck, Wrench, X } from "lucide-react";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, ErrorState, SegmentedControl, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn,
} from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { runly } from "../../lib/runly";
import { saveBlob } from "../../modules/runly.inventory/lib/save-blob";
import { describePlan, sourceOfPlan } from "../../lib/universal/query/grammar";
import { drillPlan, presentationFor, resultToHtml, resultToTsv, withoutChip } from "../../lib/universal/query/results";
import { fadeRise } from "../../lib/motion";
import { useRuntimeModules } from "../useRuntimeModules";
import { liveQueries } from "./conversation/turns";
import { takeFreshAction } from "./conversation/useHomeConversation";
import { canCopyImages, chartSvg, copyPng, copyText, svgToPng } from "./conversation/clipboard";

const HomeResultChart = lazy(() => import("./HomeResultChart"));
const fmt = (v) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(v ?? 0);
const ICONS = { Package, Truck, Wrench, ShoppingCart, SquareCheck, Calendar, FileText };
const OP_LABELS = { count: "Total", group: "Agrupar", list: "Lista" };
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const recordPath = (source, id) => source.record.replace("{id}", encodeURIComponent(id));
const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(1)}%` : "0%");
// CX8: record links read as links by underline, not by color alone, in the neutral text color (AA on every theme).
const LINK = "cursor-pointer text-left font-medium text-[hsl(var(--foreground))] underline decoration-[hsl(var(--foreground)/0.3)] underline-offset-[3px] hover:decoration-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] rounded-sm";
// CX9: in a conversation a list shows its first columns (the source declares them by priority) and the rest on demand.
const COMPACT_COLUMNS = 4;
const rowText = (row, columns) => columns.map((c) => row[c.key]).filter((v) => v != null && v !== "").join(" | ");

// CX4: actions of one row: copy it, reply about it, open its record. Only those that apply.
function RowActions({ label, text, onReference, onOpen }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-8 w-8 p-0 text-[hsl(var(--muted-foreground))]" aria-label={`Acciones de ${label}`}><MoreHorizontal size={15} aria-hidden /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem onSelect={() => copyText(text).then((ok) => (ok ? toast.success("Fila copiada.") : toast.error("El navegador no permitió copiar.")))}><Copy size={14} aria-hidden /> Copiar fila</DropdownMenuItem>
        {onReference && <DropdownMenuItem onSelect={onReference}><CornerUpLeft size={14} aria-hidden /> Responder sobre esta fila</DropdownMenuItem>}
        {onOpen && <DropdownMenuItem onSelect={onOpen}><ExternalLink size={14} aria-hidden /> Abrir registro</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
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
        "min-h-9 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none",
        // CX8: the selected pill is a neutral inversion (AA on any theme), not the accent; aria-pressed carries the state.
        active ? "bg-[hsl(var(--foreground))] text-[hsl(var(--background))]" : "fluid-glass text-[hsl(var(--foreground))] hover:bg-[var(--fluid-glass-bg-strong)]",
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Clarify({ data, source, onResolve, onMirai }) {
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
          No encuentro {data.unmatched.map((w) => `«${w}»`).join(", ")} en {source?.catalogsLabel ?? `los catálogos de ${source?.label ?? "esta aplicación"} que puedes ver`}. Si continúas, no se usará como filtro.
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

function GroupTable({ result, source, onDrill, onReference }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{result.dimensionLabel}</TableHead>
            <TableHead className="text-right">{capital(source.noun[1])}</TableHead>
            {result.kind !== "series" && <TableHead className="text-right">% del total</TableHead>}
            {result.measure && <TableHead className="text-right">{result.measure.label}</TableHead>}
            {onReference && <TableHead className="w-10"><span className="sr-only">Acciones</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.groups.map((g) => (
            <TableRow key={String(g.key)}>
              <TableCell>
                {onDrill(g, true) ? (
                  <button type="button" className={LINK} onClick={() => onDrill(g)}>{g.label}</button>
                ) : <span className="font-medium">{g.label}</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmt(g.count)}</TableCell>
              {result.kind !== "series" && <TableCell className="text-right tabular-nums text-[hsl(var(--muted-foreground))]">{pct(g.count, result.total)}</TableCell>}
              {result.measure && <TableCell className="text-right tabular-nums">{fmt(g.value)}</TableCell>}
              {onReference && (
                <TableCell className="py-1 text-right">
                  <RowActions label={g.label} text={`${result.dimensionLabel}: ${g.label} | ${fmt(g.count)}`} onReference={() => onReference({ kind: "group", text: `${result.dimensionLabel}: ${g.label} · ${fmt(g.count)} ${source.noun[g.count === 1 ? 0 : 1]}` })} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ListTable({ result, source, onOpen, onReference, compact = false }) {
  const Icon = ICONS[source.icon] ?? Package;
  const [allColumns, setAllColumns] = useState(false);
  if (!result.rows.length) return <EmptyState icon={Icon} title={`Sin ${source.noun[1]}`} description={`Ningún registro que puedas ver cumple estos filtros.`} />;
  const limited = compact && !allColumns && source.columns.length > COMPACT_COLUMNS;
  const columns = limited ? source.columns.slice(0, COMPACT_COLUMNS) : source.columns;
  const value = (r, c) => (c.number && r[c.key] != null ? fmt(r[c.key]) : (r[c.key] ?? "—"));
  const actions = (r) => (onReference || compact) && (
    <RowActions label={r[source.columns[0]?.key] ?? "registro"} text={rowText(r, source.columns)} onReference={onReference ? () => onReference({ kind: "row", text: rowText(r, source.columns) }) : null} onOpen={source.record ? () => onOpen(r.id) : null} />
  );
  return (
    <div>
      {/* Phones in a conversation: one card per record (no sideways scrolling under the composer). */}
      {compact && (
        <ul className="space-y-2 sm:hidden" aria-label={capital(source.noun[1])}>
          {result.rows.map((r) => (
            <li key={r.id} className="flex items-start gap-2 rounded-2xl bg-[hsl(var(--foreground)/0.04)] p-3">
              <dl className="min-w-0 flex-1 space-y-0.5 text-sm">
                {source.columns.slice(0, COMPACT_COLUMNS).map((c, i) => (
                  <div key={c.key} className={cn("flex gap-2", i === 0 && "text-[0.9375rem]")}>
                    <dt className="sr-only">{c.label}</dt>
                    {i === 0 && c.link ? <dd><button type="button" className={LINK} onClick={() => onOpen(r.id)}>{value(r, c)}</button></dd>
                      : <dd className={cn("min-w-0", i > 0 && "text-[hsl(var(--muted-foreground))]", c.mono && "font-mono text-xs whitespace-nowrap")}>{i > 0 && <span className="mr-1">{c.label}:</span>}{value(r, c)}</dd>}
                  </div>
                ))}
              </dl>
              {actions(r)}
            </li>
          ))}
        </ul>
      )}
      <div className={cn("overflow-x-auto", compact && "max-sm:hidden")}>
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => <TableHead key={c.key} className={cn("whitespace-nowrap", c.number && "text-right")}>{c.label}</TableHead>)}
              {(onReference || compact) && <TableHead className="w-10"><span className="sr-only">Acciones</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.rows.map((r) => (
              <TableRow key={r.id}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={cn(c.mono && "whitespace-nowrap font-mono text-xs", c.number && "text-right tabular-nums", c.link && "min-w-40")}>
                    {c.link ? <button type="button" className={LINK} onClick={() => onOpen(r.id)}>{r[c.key] ?? "—"}</button> : value(r, c)}
                  </TableCell>
                ))}
                {(onReference || compact) && <TableCell className="py-1 text-right">{actions(r)}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {compact && source.columns.length > COMPACT_COLUMNS && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 max-sm:hidden" aria-expanded={allColumns} onClick={() => setAllColumns((v) => !v)}>
          {allColumns ? "Menos columnas" : `Todas las columnas (${source.columns.length})`}
        </Button>
      )}
    </div>
  );
}

// CX2: the chart as an image (PNG and SVG) with the theme's colors, and copied to the clipboard where the browser allows.
function ChartActions({ chartRef, title, legend }) {
  // Pie legends live outside the SVG: written in with each slice's rendered color.
  const build = () => {
    const sectors = [...(chartRef.current?.querySelectorAll(".recharts-pie-sector path") ?? [])];
    return chartSvg(chartRef.current, { title, legend: legend.map((l, i) => ({ ...l, color: sectors[i] ? getComputedStyle(sectors[i]).fill : "#888" })) });
  };
  const name = `${title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "grafica"}`;
  async function png() {
    const svg = build();
    if (!svg) { toast.error("No se encontró la gráfica."); return; }
    try { saveBlob(await svgToPng(svg), `${name}.png`); } catch (err) { toast.error(err?.message ?? "No se pudo generar la imagen."); }
  }
  async function copy() {
    const svg = build();
    if (!svg) { toast.error("No se encontró la gráfica."); return; }
    if (await copyPng(svgToPng(svg))) toast.success("Gráfica copiada como imagen.");
    else toast.error("Este navegador no permite copiar imágenes; usa «Descargar PNG».");
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="gap-1.5"><ImageIcon size={14} aria-hidden /> Gráfica</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {canCopyImages() && <DropdownMenuItem onSelect={copy}>Copiar como imagen</DropdownMenuItem>}
        <DropdownMenuItem onSelect={png}>Descargar PNG</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => { const svg = build(); if (svg) saveBlob(new Blob([svg.svg], { type: "image/svg+xml" }), `${name}.svg`); else toast.error("No se encontró la gráfica."); }}>Descargar SVG</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// work: { plan, text, steps, needsDimension }. In a conversation (Home 3) it is one answer among others: onClose is
// absent, `note` says when the figures were read, and `freshKey` names a reply created in this tab by an explicit
// "exporta" / "informe": that export runs once, never on a reload, a remount or a re-render.
// onRowReference(part): CX4, reply about one row or group (Home conversation only). compact: inside a conversation.
export function HomeQueryWorkspace({ work, onChange, onClose, onMirai, freshKey = null, note = null, onRowReference = null, compact = false }) {
  const chartRef = useRef(null);
  const navigate = useNavigate();
  const titleId = useId();
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const plan = work.plan;
  const request = useMemo(() => fetchable(plan), [plan]);
  const { availableModules } = useRuntimeModules();
  // Same cache as the composer: the declaration of the source being asked (labels, dimensions, columns).
  const { data: sources } = useQuery({
    queryKey: ["home-query-sources", activeCompanyId],
    queryFn: ({ signal }) => runly.home.sources(token, signal),
    enabled: Boolean(token && activeCompanyId),
    staleTime: 5 * 60_000,
    select: (d) => d?.sources ?? [],
  });
  const q = useQuery({
    queryKey: ["home-query", activeCompanyId, request],
    // At most a few live re-runs at once; one that leaves the screen is cancelled (React Query aborts the signal).
    queryFn: ({ signal }) => liveQueries(() => runly.home.query(request, token, signal), signal),
    enabled: Boolean(token && activeCompanyId) && !work.needsDimension,
    staleTime: 30_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const data = q.data;
  const ok = data?.status === "ok" ? data : null;
  const source = data?.source ?? sourceOfPlan(plan, sources);
  const [busy, setBusy] = useState(null);

  // Resolved words become ids in the plan (continuations build on them); the cache is seeded, so no second request.
  useEffect(() => {
    if (!ok || !plan.terms?.length || q.isPlaceholderData) return;
    const next = { ...ok.plan, ...(plan.present ? { present: plan.present } : {}) };
    queryClient.setQueryData(["home-query", activeCompanyId, fetchable(next)], ok);
    onChange({ ...work, plan: next });
  }, [ok, plan, q.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = describePlan(ok ? { ...ok.plan, terms: plan.terms } : plan, source);
  async function download(format, target) {
    setBusy(`${target}:${format}`);
    try {
      const { blob, headers } = await runly.home.exportQuery({ plan: fetchable(ok?.plan ?? plan), format, target, title }, token);
      const name = /filename="([^"]+)"/.exec(headers.get("Content-Disposition") ?? "")?.[1] ?? `consulta.${format}`;
      saveBlob(blob, name);
      toast.success(format === "pdf" ? "Informe descargado." : target === "records" ? `${headers.get("X-Export-Count") ?? ""} ${source?.noun?.[1] ?? "registros"} exportados.`.trim() : "Tabla exportada.");
    } catch (err) {
      toast.error(err?.message ?? "No se pudo exportar.");
    } finally {
      setBusy(null);
    }
  }

  // "Exportar a Excel" / "Informe" typed in this tab: taken once from the in-memory registry (a second mount finds nothing).
  useEffect(() => {
    if (!ok || !freshKey || q.isPlaceholderData) return;
    const fresh = takeFreshAction(freshKey);
    if (!fresh) return;
    if (fresh.action === "report") download("pdf", "table");
    else download(fresh.format ?? "xlsx", ok.result.kind === "list" ? "records" : "table");
  }, [ok, freshKey, q.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPlan = (next, extra = {}) => onChange({ ...work, plan: next, needsDimension: false, ...extra });
  // A note draft with the result as shown (fixed template). Explicit: the person presses the button.
  async function toNote() {
    setBusy("note");
    try {
      const { saveHtmlAsNote } = await import("../../modules/runly.chat/lib/transcriptNote");
      const stamp = new Date().toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
      const note = await saveHtmlAsNote({ token, title, html: resultToHtml({ title, chips: ok.chips, result: ok.result, source, stamp }) });
      toast.success("Nota creada con el resultado.", { action: note?.id ? { label: "Abrir nota", onClick: () => navigate(`/app/m/runly.notes/notes?note=${note.id}`) } : undefined });
    } catch (err) {
      toast.error(err?.message ?? "No se pudo crear la nota.");
    } finally {
      setBusy(null);
    }
  }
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
    <motion.section variants={fadeRise} initial="hidden" animate="show" aria-labelledby={titleId} className={cn("fluid-glass w-full rounded-[1.75rem] p-4 text-left md:p-6", !freshKey && !note && "mt-4")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">{(() => { const Icon = ICONS[source?.icon] ?? Package; return <Icon size={13} aria-hidden />; })()} Consulta · {source?.label ?? "Runly"}</p>
          <h2 id={titleId} className="mt-1 text-balance text-xl font-semibold tracking-[-0.02em] text-[hsl(var(--foreground))] md:text-2xl">{title}</h2>
          {work.steps?.length > 0 && <p className="mt-1 truncate text-xs text-[hsl(var(--muted-foreground))]">{work.steps.map((s) => `«${s}»`).join(" → ")}</p>}
          {note && <div className="mt-1.5 text-xs text-[hsl(var(--muted-foreground))]">{note}</div>}
        </div>
        {onClose && <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Inicio</Button>}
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

      {plan.op !== "duplicates" && source && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            variant="subtle"
            ariaLabel="Tipo de resultado"
            value={opValue}
            onChange={(op) => setPlan({ ...plan, op, ...(op === "group" ? { groupBy: plan.groupBy ?? source.quick[0] ?? source.dimensions[0]?.key } : {}), page: 1 })}
            options={["count", "group", "list"].filter((op) => source.ops.includes(op)).map((op) => ({ value: op, label: OP_LABELS[op] }))}
          />
          {plan.op === "group" && result?.kind !== "number" && (
            <SegmentedControl
              size="sm"
              variant="subtle"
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
      {(plan.op === "group" || work.needsDimension) && source && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Agrupar por">
          <span className="mr-1 text-xs text-[hsl(var(--muted-foreground))]">{work.needsDimension ? "¿Por qué quieres agruparlo?" : "Por"}</span>
          {source.dimensions.map(({ key, label }) => (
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
                  source={source}
                  onResolve={(ids) => setPlan({ ...data.plan, filters: { ...data.plan.filters, ...ids }, ...(plan.present ? { present: plan.present } : {}) })}
                  onMirai={onMirai ? () => onMirai(work.text) : null}
                />
              ) : (
                <div className={cn("transition-opacity duration-150 motion-reduce:transition-none", q.isPlaceholderData && "opacity-50")}>
                  {result.kind === "number" && (
                    <div>
                      <p className="text-5xl font-semibold tracking-[-0.03em] tabular-nums text-[hsl(var(--foreground))] md:text-6xl">{fmt(result.total)}</p>
                      <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">{result.total === 1 ? source.noun[0] : source.noun[1]} que puedes ver con estos filtros</p>
                      {result.measure && <p className="mt-3 text-2xl font-semibold tabular-nums">{fmt(result.value)} <span className="text-sm font-normal text-[hsl(var(--muted-foreground))]">{result.measure.label.toLowerCase()}</span></p>}
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {source.quick.map((d) => <Pill key={d} active={false} onClick={() => setPlan({ ...plan, op: "group", groupBy: d, page: 1 })}>Por {(source.dimensions.find((x) => x.key === d)?.label ?? d).toLowerCase()}</Pill>)}
                        {source.ops.includes("list") && <Pill active={false} onClick={() => setPlan({ ...plan, op: "list", page: 1 })}>Ver la lista</Pill>}
                      </div>
                    </div>
                  )}
                  {result.kind !== "number" && (
                    <p className="mb-3 text-sm text-[hsl(var(--muted-foreground))]">
                      {result.duplicates
                        ? (result.groups.length ? `${fmt(result.groups.length)}${result.more ? "+" : ""} identificadores repetidos entre los activos que puedes ver.` : "No hay identificadores repetidos entre los activos que puedes ver.")
                        : result.kind === "list" ? `${fmt(result.total)} ${source.noun[1]} · página ${result.page}`
                          : `${fmt(result.total)} ${source.noun[1]} en ${fmt(result.groupTotal)}${result.groupTotalCapped ? "+" : ""} ${result.groupTotal === 1 ? "grupo" : "grupos"}${result.measure ? ` · ${result.measure.label.toLowerCase()}: ${fmt(result.value)}` : ""}${result.more ? ` · se muestran ${result.groups.length}, hay más grupos` : ""}`}
                    </p>
                  )}
                  {result.kind === "list" && <ListTable result={result} source={source} onOpen={(id) => navigate(recordPath(source, id))} onReference={onRowReference} compact={compact} />}
                  {(result.kind === "groups" || result.kind === "series") && (
                    ["bar", "pie", "line"].includes(presentation.mode) && result.groups.length ? (
                      <>
                        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                          <div ref={chartRef}>
                          <HomeResultChart mode={presentation.mode} groups={result.measure ? result.groups.map((g) => ({ ...g, count: g.value })) : result.groups} series={result.measure?.label ?? capital(source?.noun?.[1] ?? "registros")} decimals={Boolean(result.measure)} onSelect={(g) => drill(g)} label={`${title}. ${result.groups.slice(0, 8).map((g) => `${g.label}: ${result.measure ? g.value : g.count}`).join("; ")}`} />
                          </div>
                        </Suspense>
                        {presentation.note && <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">{presentation.note}</p>}
                        <div className="sr-only focus-within:not-sr-only focus-within:mt-4"><GroupTable result={result} source={source} onDrill={drill} onReference={onRowReference} /></div>
                      </>
                    ) : result.groups.length ? <GroupTable result={result} source={source} onDrill={drill} onReference={onRowReference} />
                      : !result.duplicates && <EmptyState icon={ICONS[source.icon] ?? Package} title={`Sin ${source.noun[1]}`} description="Ningún registro que puedas ver cumple estos filtros." />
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
              <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={Boolean(busy)}>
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
              <DropdownMenuLabel>{capital(source.noun[1])} individuales ({fmt(result.total)}{result.total > 5000 && source.module !== "runly.inventory" ? ", hasta 5,000" : ""})</DropdownMenuLabel>
              <DropdownMenuItem disabled={result.duplicates || !source.records} onSelect={() => download("xlsx", "records")}>Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem disabled={result.duplicates || !source.records} onSelect={() => download("csv", "records")}>CSV</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={Boolean(busy)} onClick={() => download("pdf", "table")}>
            {busy?.endsWith("pdf") ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <FileText size={14} aria-hidden />} Informe PDF
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" title="Copia la página visible como tabla (se pega en Excel)" onClick={() => copyText(resultToTsv(result, source)).then((ok) => (ok ? toast.success(result.kind === "list" && result.more ? "Página visible copiada; para todos los registros usa Exportar." : "Resultado copiado.") : toast.error("El navegador no permitió copiar.")))}>
            <ClipboardCopy size={14} aria-hidden /> Copiar
          </Button>
          {(result.kind === "groups" || result.kind === "series") && ["bar", "pie", "line"].includes(presentation.mode) && result.groups.length > 0 && (
            <ChartActions chartRef={chartRef} title={title} legend={presentation.mode === "pie" ? result.groups.map((g) => ({ label: g.label, value: fmt(result.measure ? g.value : g.count) })) : []} />
          )}
          {availableModules.some((m) => m.key === "runly.notes") && (
            <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={Boolean(busy)} onClick={toNote}>
              {busy === "note" ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <NotebookPen size={14} aria-hidden />} Crear nota
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => navigate(source.path)}>
            <ExternalLink size={14} aria-hidden /> Abrir {source.label}
          </Button>
          <p className="ml-auto text-xs text-[hsl(var(--muted-foreground))]">Fuente: {source.label} · {source.note}{source.module === "runly.inventory" && !ok.plan.filters?.adminStatus ? " · sin bajas" : ""}</p>
        </div>
      )}
    </motion.section>
  );
}

export default HomeQueryWorkspace;
