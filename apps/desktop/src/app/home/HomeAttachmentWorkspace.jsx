// Home 2.1 Q3: files attached to the Home, worked on in place. Nothing is read
// until the person presses «Procesar»; files go only to this instance's API
// (deterministic readers, never an AI provider) and are never stored. Images
// and scanned PDFs are recognized by the instance's Content Intelligence as a
// temporary job (HomeTempRecognition); saving to Archivos stays explicit.
// Loaded on demand.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { motion } from "motion/react";
import { ArrowLeft, Check, Loader2, Play, Save, Sparkles, X } from "lucide-react";
import { FileTypeIcon, fileTypeStyle } from "../../components/FileTypeIcon";
import { Button, EmptyState, ErrorState, SelectField, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { buildDataset } from "../../lib/universal/data/dataset";
import { contextKey } from "../../lib/universal/data/context";
import { runly } from "../../lib/runly";
import { ATTACH_LIMITS, columnStats, columnValues, detectSerialColumn, formatBytes, kindOf, withHeader } from "../../lib/universal/query/attachments";
import { fadeRise } from "../../lib/motion";
import { HomeSerialCompare } from "./HomeSerialCompare";
import { HomeDataExplorer } from "./HomeDataExplorer";
import { HomeFileCompare } from "./HomeFileCompare";
import { HomeSourceLookup } from "./HomeSourceLookup";
import { HomeRecognizedText } from "./HomeRecognizedText";
import { HomeDocumentText } from "./HomeDocumentText";
import { HomeTempRecognition } from "./HomeTempRecognition";

// Rows read per sheet by the server (ATTACHMENT_LIMITS.rows).
const ATTACH_LIMITS_ROWS = 5000;
const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const DOC_KIND = { digital: "PDF con texto digital", scanned: "PDF escaneado", mixed: "PDF mixto (texto digital y escaneo)" };
const STATUS = { pending: "Adjunto recibido", processing: "Procesando...", done: "Listo", error: "Error", cancelled: "Cancelado", unsupported: "Formato no compatible" };
// What a finished reading made available: data of a sheet, text of a document, or a recognition still to come.
const doneLabel = (data) => (data?.kind === "xml" ? "XML fiscal" : data?.kind === "sheet" ? "Datos disponibles" : data?.kind === "image" || data?.scanned ? "Reconociendo texto" : "Texto disponible");
// Readings of this tab, by attachment: a re-render, a remount or a scroll back never reads the same file twice.
const inspected = new Map();

const NO_HEADER = "none";
const TABS = [["data", "Explorar datos"], ["inventory", "Comparar con Inventario"], ["file", "Comparar con otro archivo"], ["lookup", "Buscar en Runly"]];

function SheetDetail({ data, others }) {
  const [tab, setTab] = useState("data");
  const [sheetIdx, setSheetIdx] = useState(() => Math.max(0, data.sheets.findIndex((s) => s.rows.length)));
  const raw = data.sheets[sheetIdx] ?? data.sheets[0];
  const [headerRow, setHeaderRow] = useState(raw.headerRow);
  useEffect(() => setHeaderRow(raw.headerRow), [raw]);
  const sheet = useMemo(() => withHeader(raw, headerRow), [raw, headerRow]);
  const [col, setCol] = useState(() => detectSerialColumn(sheet.headers, sheet.rows));
  useEffect(() => setCol(detectSerialColumn(sheet.headers, sheet.rows)), [sheet]);
  const stats = useMemo(() => (col >= 0 ? columnStats(sheet.rows, col) : null), [sheet, col]);
  const values = useMemo(() => (col >= 0 ? columnValues(sheet.rows, col) : []), [sheet, col]);
  const lossy = col >= 0 ? raw.lossy?.[col] ?? 0 : 0;
  // The dataset of the sheet on screen: its column corrections live here for as long as the sheet and header stay.
  const base = useMemo(() => buildDataset({ name: raw.name, headers: sheet.headers, rows: sheet.rows, truncated: raw.truncated, lossy: raw.lossy }), [raw, sheet]);
  const [dataset, setDataset] = useState(base);
  useEffect(() => setDataset(base), [base]);
  if (!sheet.headers.length) return <EmptyState title="La hoja está vacía" description="Elige otra hoja o revisa el archivo." />;
  const headerOptions = [
    { value: NO_HEADER, label: "Sin encabezados" },
    ...raw.rows.slice(0, 20).map((r) => ({ value: String(r.n), label: `Fila ${r.n}: ${r.c.filter(Boolean).slice(0, 3).join(" · ").slice(0, 60)}` })),
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {data.sheets.length > 1 && (
          <SelectField label="Hoja" value={String(sheetIdx)} onValueChange={(v) => setSheetIdx(Number(v))} options={data.sheets.map((s, i) => ({ value: String(i), label: `${s.name} (${fmt(s.rows.length)} filas)` }))} />
        )}
        <SelectField label="Fila de encabezados" value={headerRow == null ? NO_HEADER : String(headerRow)} onValueChange={(v) => setHeaderRow(v === NO_HEADER ? null : Number(v))} options={headerOptions} />
        <SelectField
          label="Columna con números de serie"
          value={col >= 0 ? String(col) : undefined}
          placeholder="Elige la columna"
          onValueChange={(v) => setCol(Number(v))}
          options={sheet.headers.map((h, i) => ({ value: String(i), label: h }))}
        />
      </div>
      {raw.headerConfidence === "low" && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          No está claro qué fila tiene los encabezados. Revisa la vista previa y elige la fila correcta antes de comparar.
        </p>
      )}
      {lossy > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {fmt(lossy)} {lossy === 1 ? "valor de esta columna perdió" : "valores de esta columna perdieron"} dígitos en el archivo original (Excel guarda como máximo 15 dígitos o los mostró en notación científica). Runly no puede recuperarlos: guarda la columna como texto en Excel y vuelve a adjuntarlo.
        </p>
      )}
      {(raw.truncated || data.moreSheets) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Solo se leyeron las primeras {fmt(ATTACH_LIMITS_ROWS)} filas, 50 columnas y 10 hojas del archivo.
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14">Fila</TableHead>
              {sheet.headers.slice(0, 8).map((h, i) => <TableHead key={i} className={cn(i === col && "text-(--brand-primary-text) dark:text-(--brand-primary-on-dark)")}>{h}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sheet.rows.slice(0, 6).map((r) => (
              <TableRow key={r.n}>
                <TableCell className="tabular-nums text-[hsl(var(--muted-foreground))]">{r.n}</TableCell>
                {r.c.slice(0, 8).map((v, i) => <TableCell key={i} className={cn("max-w-48 truncate", i === col && "font-mono text-xs font-medium")}>{v}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {stats && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {fmt(stats.rows)} filas con datos · {fmt(stats.unique)} valores distintos · {fmt(stats.repeated)} repetidos en el archivo · {fmt(stats.empty)} vacíos
        </p>
      )}
      <div role="tablist" aria-label="Qué hacer con la hoja" className="flex flex-wrap gap-2 border-t border-[hsl(var(--border))] pt-4">
        {TABS.map(([k, label]) => <Button key={k} type="button" role="tab" aria-selected={tab === k} variant={tab === k ? "default" : "outline"} size="sm" onClick={() => setTab(k)}>{label}</Button>)}
      </div>
      <div role="tabpanel">
        {tab === "data" && <HomeDataExplorer ds={dataset} onDataset={setDataset} />}
        {tab === "inventory" && (col >= 0 ? <HomeSerialCompare values={values} sourceLabel={`la columna «${sheet.headers[col]}»`} /> : <p className="text-sm">Elige la columna que contiene los números de serie para compararla con Inventario.</p>)}
        {tab === "file" && <HomeFileCompare ds={dataset} others={others} />}
        {tab === "lookup" && <HomeSourceLookup ds={dataset} defaultCol={Math.max(col, 0)} />}
      </div>
    </div>
  );
}

// Word, text and PDF: the text page by page (reading order for PDFs), what was and was not read said out loud, then the
// identifiers found. Scanned or partly scanned PDFs offer recognition without saving the file.
function DocumentDetail({ entry, data }) {
  const values = useMemo(() => data.identifiers.map((value, i) => ({ row: i + 1, value })), [data.identifiers]);
  const pages = useMemo(() => (data.pages
    ? data.pages.map((p) => ({ key: p.page, label: `Página ${p.page}`, text: p.text, source: "digital", note: p.status === "empty" ? "sin texto digital" : p.status === "low" ? "muy poco texto" : p.columns === 2 ? "dos columnas" : null }))
    : [{ key: 1, label: entry.file.name, text: data.text, source: "digital" }]), [data, entry.file.name]);
  const weak = (data.pages ?? []).filter((p) => p.status !== "ok").map((p) => p.page);
  const tables = (data.pages ?? []).reduce((n, p) => n + (p.tables?.length ?? 0), 0);
  const limited = data.pageCount && data.pagesRead < data.pageCount;
  return (
    <div className="space-y-4">
      {data.pageCount != null && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {DOC_KIND[data.docKind] ?? "PDF"} · {fmt(data.pagesRead)} de {fmt(data.pageCount)} {data.pageCount === 1 ? "página leída" : "páginas leídas"}
          {tables ? ` · ${fmt(tables)} ${tables === 1 ? "tabla reconstruida" : "tablas reconstruidas"} (aproximado, revisa las columnas)` : ""}
        </p>
      )}
      {(limited || data.truncated) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {limited ? `Solo se leyeron las primeras ${fmt(data.pagesRead)} páginas de ${fmt(data.pageCount)}.` : "El texto es muy largo y se cortó."} Para el resto, guarda el archivo en Archivos y búscalo ahí.
        </p>
      )}
      {weak.length > 0 && data.docKind === "mixed" && (
        <div className="space-y-2">
          <p className="text-sm">Las páginas {weak.slice(0, 12).join(", ")}{weak.length > 12 ? "…" : ""} no tienen texto digital. Puedes reconocerlas con OCR sin guardar el archivo.</p>
          <HomeTempRecognition file={entry.file} refId={entry.id} label="Reconocer el documento completo" />
        </div>
      )}
      {pages.some((p) => p.text.trim()) && <HomeDocumentText name={entry.file.name} pages={pages} />}
      {values.length ? (
        <>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{fmt(values.length)} posibles identificadores encontrados en el texto (por ejemplo {data.identifiers.slice(0, 3).join(", ")}).</p>
          <HomeSerialCompare values={values} sourceLabel="los identificadores del documento" rowLabel="N.º" />
        </>
      ) : <p className="text-sm text-[hsl(var(--muted-foreground))]">El texto no contiene valores con forma de número de serie.</p>}
    </div>
  );
}

// Images and scanned PDFs: the text is recognized by the instance's recognition service as a temporary job (nothing is saved);
// saving to Archivos stays an explicit second choice that also keeps the file and makes it searchable.
function NeedsRecognition({ entry, data, url }) {
  const navigate = useNavigate();
  const { session } = useAuth();
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState(null);
  async function save() {
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", entry.file);
      const res = await runly.files.upload(form, session?.access_token);
      setSavedId(res?.data?.id ?? res?.id ?? null);
      toast.success("Guardado en Archivos.", { action: { label: "Abrir Archivos", onClick: () => navigate("/app/m/runly.files") } });
    } catch (err) {
      toast.error(err?.message ?? "No se pudo guardar en Archivos.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-4">
      {url && <img src={url} alt={`Vista previa de ${entry.file.name}`} className="max-h-80 rounded-xl object-contain" />}
      {savedId ? <HomeRecognizedText fileId={savedId} /> : (<>
        <p className="text-sm">{data.scanned ? "Este PDF no tiene texto digital: parece un escaneo." : "Es una imagen."} Su texto se reconoce en este servidor sin guardarlo.</p>
        <HomeTempRecognition file={entry.file} refId={entry.id} autoStart />
        <div className="flex flex-wrap items-center gap-3 border-t border-[hsl(var(--border))] pt-3">
          <Button type="button" variant="outline" size="sm" className="gap-2" disabled={saving} onClick={save}>
            {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />} Guardar en Archivos y reconocer
          </Button>
          <p className="max-w-md text-xs text-[hsl(var(--muted-foreground))]">Opcional: conserva el archivo y lo vuelve buscable desde Archivos.</p>
        </div>
      </>)}
    </div>
  );
}

export default function HomeAttachmentWorkspace({ work, onChange, onClose, conversationId = null }) {
  const { session, userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const token = session?.access_token;
  const [states, setStates] = useState({});
  // Files given to MirAI on purpose: id -> { status: sending | ready | error, alias, name, error }. Only their exact reading is kept (45 min), never the file.
  const [forMirai, setForMirai] = useState({});
  const titleId = useId();
  const ctxKey = contextKey({ companyId: activeCompanyId, userId: session?.user?.id, permissions: userProfile?.permissions });
  const ctxRef = useRef(ctxKey);
  // A different company, person or set of permissions drops every reading and dataset of this work: what was read before
  // may include what the new context must not see.
  useEffect(() => {
    if (ctxRef.current === ctxKey) return;
    ctxRef.current = ctxKey;
    controllers.current.forEach((c) => c.abort());
    setStates({}); setForMirai({});
  }, [ctxKey]);
  const [selected, setSelected] = useState(work.files[0]?.id ?? null);
  const controllers = useRef(new Map());
  const set = (id, patch) => setStates((s) => ({ ...s, [id]: { ...s[id], ...patch } }));

  // Image previews live only while the file is attached.
  const urls = useMemo(() => new Map(work.files.filter((f) => kindOf(f.file.name) === "image").map((f) => [f.id, URL.createObjectURL(f.file)])), [work.files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  // Leaving (Inicio, company switch, logout) cancels every read in flight.
  useEffect(() => () => controllers.current.forEach((c) => c.abort()), []);
  useEffect(() => {
    if (!work.files.some((f) => f.id === selected)) setSelected(work.files[0]?.id ?? null);
  }, [work.files, selected]);

  async function sendToMirai() {
    const todo = work.files.filter((f) => forMirai[f.id]?.status !== "ready" && forMirai[f.id]?.status !== "sending");
    for (const entry of todo) {
      setForMirai((m) => ({ ...m, [entry.id]: { status: "sending" } }));
      try {
        const res = await runly.home.documentAttach(conversationId, entry.file, token);
        const d = res?.data ?? res;
        setForMirai((m) => ({ ...m, [entry.id]: { status: "ready", alias: d.alias, note: d.note ?? null, pending: d.state === "pending_processing", sheets: (d.tables ?? []).length } }));
      } catch (err) {
        setForMirai((m) => ({ ...m, [entry.id]: { status: "error", error: err?.message ?? "No se pudo preparar el archivo." } }));
      }
    }
  }
  async function dropFromMirai(id) {
    const alias = forMirai[id]?.alias;
    setForMirai(({ [id]: _gone, ...rest }) => rest);
    if (alias && conversationId) await runly.home.documentRelease(conversationId, alias, token).catch(() => null);
  }

  async function processOne(entry) {
    if (kindOf(entry.file.name) === "xml") { set(entry.id, { status: "done", data: { kind: "xml" } }); return; }
    if (inspected.has(entry.id)) { set(entry.id, { status: "done", data: inspected.get(entry.id) }); return; }
    const ctrl = new AbortController();
    controllers.current.set(entry.id, ctrl);
    set(entry.id, { status: "processing", error: null });
    try {
      const data = await runly.home.inspectAttachment(entry.file, token, ctrl.signal);
      if (!ctrl.signal.aborted) { inspected.set(entry.id, data); set(entry.id, { status: "done", data }); }
    } catch (err) {
      if (!ctrl.signal.aborted) set(entry.id, { status: err?.status === 415 || /formato admitido/.test(err?.message ?? "") ? "unsupported" : "error", error: err?.message ?? "No se pudo leer el archivo." });
    } finally {
      controllers.current.delete(entry.id);
    }
  }

  async function processAll() {
    const queue = work.files.filter((f) => !["done", "processing"].includes(states[f.id]?.status));
    const run = async () => { for (let next = queue.shift(); next; next = queue.shift()) await processOne(next); };
    await Promise.all(Array.from({ length: ATTACH_LIMITS.concurrency }, run));
  }

  function cancel(id) {
    controllers.current.get(id)?.abort();
    set(id, { status: "cancelled" });
  }

  function remove(id) {
    controllers.current.get(id)?.abort();
    if (forMirai[id]) dropFromMirai(id);
    const files = work.files.filter((f) => f.id !== id);
    setStates(({ [id]: _gone, ...rest }) => rest);
    if (files.length || !onClose) onChange({ ...work, files }); else onClose();
  }

  // Sending the files is the action: they are read right away on this instance (deterministic readers, never an AI
  // provider), once per tab. «Procesar» stays for what was cancelled or failed.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !token) return;
    autoStarted.current = true;
    processAll();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = work.files.some((f) => !["done", "processing", "unsupported"].includes(states[f.id]?.status));
  const current = work.files.find((f) => f.id === selected);
  const st = current ? states[current.id] : null;

  return (
    <motion.section variants={fadeRise} initial="hidden" animate="show" aria-labelledby={titleId} className={cn("fluid-glass w-full rounded-[1.75rem] p-4 text-left md:p-6", onClose && "mt-4")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Archivos adjuntos · no se guardan ni se envían a ningún asistente</p>
          <h2 id={titleId} className="mt-1 text-2xl font-semibold tracking-tight">{work.files.length === 1 ? work.files[0].file.name : `${work.files.length} archivos`}</h2>
        </div>
        {onClose && <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Inicio</Button>}
      </div>

      <ul className="mt-4 flex flex-wrap gap-2" aria-label="Archivos">
        {work.files.map((f) => {
          const s = states[f.id]?.status ?? "pending";
          return (
            <li key={f.id} className={cn("flex items-center gap-2 rounded-full py-1 pl-1 pr-1.5", f.id === selected ? "bg-(--brand-primary)/12" : "fluid-glass")}>
              <button type="button" onClick={() => setSelected(f.id)} aria-current={f.id === selected || undefined} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-full pl-1 text-left">
                {urls.get(f.id) ? <img src={urls.get(f.id)} alt="" className="h-8 w-8 rounded-full object-cover" /> : <span className={cn("flex h-8 w-8 items-center justify-center rounded-full", fileTypeStyle(f.file.type, f.file.name).tile)}><FileTypeIcon mimeType={f.file.type} name={f.file.name} size={15} /></span>}
                <span className="min-w-0">
                  <span className="block max-w-48 truncate text-sm font-medium">{f.file.name}</span>
                  <span className={cn("block text-[11px]", s === "error" ? "text-[hsl(var(--destructive))]" : "text-[hsl(var(--muted-foreground))]")}>
                    {formatBytes(f.file.size)} · {s === "done" ? doneLabel(states[f.id]?.data) : STATUS[s]}
                  </span>
                </span>
              </button>
              {s === "processing" ? (
                <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => cancel(f.id)}>Cancelar</Button>
              ) : (
                <button type="button" aria-label={`Quitar ${f.file.name}`} onClick={() => remove(f.id)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.08)]">
                  <X size={14} aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {conversationId && (
        <div className="mt-4 rounded-2xl fluid-glass p-3" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" className="gap-2" onClick={sendToMirai} disabled={work.files.every((f) => ["ready", "sending"].includes(forMirai[f.id]?.status))}>
              <Sparkles size={15} aria-hidden /> Analizar con MirAI
            </Button>
            <p className="min-w-0 flex-1 text-xs text-[hsl(var(--muted-foreground))]">MirAI compara con la lectura exacta de estos archivos (no el archivo) durante 45 minutos. No se envían a ningún proveedor de IA ni se guardan en Archivos.</p>
          </div>
          {work.files.some((f) => forMirai[f.id]) && (
            <ul className="mt-3 space-y-1 text-xs">
              {work.files.filter((f) => forMirai[f.id]).map((f) => { const m = forMirai[f.id]; return (
                <li key={f.id} className="flex items-center gap-2">
                  {m.status === "sending" ? <Loader2 size={13} className="animate-spin" aria-hidden /> : m.status === "ready" ? <Check size={13} aria-hidden /> : <X size={13} aria-hidden />}
                  <span className="min-w-0 truncate font-medium">{f.file.name}</span>
                  <span className={cn(m.status === "error" ? "text-[hsl(var(--destructive))]" : "text-[hsl(var(--muted-foreground))]")}>
                    {m.status === "sending" ? "preparando..." : m.status === "ready" ? `disponible como ${m.alias}${m.sheets > 1 ? ` · ${m.sheets} hojas o tablas` : ""}${m.pending ? " · imagen o escaneo: usa «Reconocer texto»" : ""}` : m.error}
                  </span>
                </li>
              ); })}
              {work.files.every((f) => forMirai[f.id]?.status === "ready") && <li className="pt-1 text-[hsl(var(--muted-foreground))]">Listo. Escribe, por ejemplo: «compara estos documentos por la columna Serie».</li>}
            </ul>
          )}
        </div>
      )}

      {pending && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" className="gap-2" onClick={processAll}><Play size={15} aria-hidden /> Procesar</Button>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Se leen en este servidor con lectores de Excel, CSV, PDF y Word. Máximo {ATTACH_LIMITS.files} archivos, 10 MB cada uno.</p>
        </div>
      )}

      <div className="mt-6" aria-live="polite">
        {!current || !st || st.status === "pending" || st.status === "cancelled" ? (
          current && kindOf(current.file.name) === "image" && urls.get(current.id)
            ? <img src={urls.get(current.id)} alt={`Vista previa de ${current.file.name}`} className="max-h-80 rounded-xl object-contain" />
            : <p className="text-sm text-[hsl(var(--muted-foreground))]">{st?.status === "cancelled" ? "Lectura cancelada. Pulsa «Procesar» para intentarlo de nuevo." : "Pulsa «Procesar» para leer el archivo."}</p>
        ) : st.status === "processing" ? (
          <p className="flex items-center gap-2 text-sm"><Loader2 size={15} className="animate-spin" aria-hidden /> Leyendo «{current.file.name}»...</p>
        ) : st.status === "unsupported" ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{st.error || "Este formato no se puede leer aquí."}</p>
        ) : st.status === "error" ? (
          <ErrorState title="No se pudo leer el archivo" description={st.error} showReport={false} onRetry={() => processOne(current)} />
        ) : st.data.kind === "xml" ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">XML fiscal: se lee con «Analizar con MirAI» (conceptos, importes e impuestos tal como dice el archivo; no se valida ante el SAT).</p>
        ) : st.data.kind === "sheet" ? (
          <SheetDetail key={current.id} data={st.data} others={work.files.filter((f) => f.id !== current.id).map((f) => ({ id: f.id, name: f.file.name, data: states[f.id]?.status === "done" ? states[f.id].data : null }))} />
        ) : st.data.kind === "image" || st.data.scanned ? (
          <NeedsRecognition key={current.id} entry={current} data={st.data} url={urls.get(current.id)} />
        ) : (
          <DocumentDetail key={current.id} entry={current} data={st.data} />
        )}
      </div>
    </motion.section>
  );
}
