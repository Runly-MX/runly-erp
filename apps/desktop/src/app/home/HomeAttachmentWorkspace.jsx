// Home 2.1 Q3: files attached to the Home, worked on in place. Nothing is read
// until the person presses «Procesar»; files go only to this instance's API
// (deterministic readers, never an AI provider) and are never stored. Images
// and scanned PDFs are not read here: saving them to Archivos (explicit) lets
// Content Intelligence recognize their text. Loaded on demand.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { motion } from "motion/react";
import { ArrowLeft, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Play, Save, X } from "lucide-react";
import { Button, EmptyState, ErrorState, SelectField, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { ATTACH_LIMITS, columnStats, columnValues, detectSerialColumn, formatBytes, kindOf, withHeader } from "../../lib/universal/query/attachments";
import { fadeRise } from "../../lib/motion";
import { HomeSerialCompare } from "./HomeSerialCompare";
import { HomeRecognizedText } from "./HomeRecognizedText";

// Rows read per sheet by the server (ATTACHMENT_LIMITS.rows).
const ATTACH_LIMITS_ROWS = 5000;
const fmt = (v) => new Intl.NumberFormat("es-MX").format(v ?? 0);
const ICONS = { sheet: FileSpreadsheet, document: FileText, image: ImageIcon };
const STATUS = { pending: "Sin procesar", processing: "Procesando...", done: "Listo", error: "Error", cancelled: "Cancelado" };

const NO_HEADER = "none";

function SheetDetail({ data }) {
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
              {sheet.headers.slice(0, 8).map((h, i) => <TableHead key={i} className={cn(i === col && "text-(--brand-primary)")}>{h}</TableHead>)}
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
      {col >= 0 ? <HomeSerialCompare values={values} sourceLabel={`la columna «${sheet.headers[col]}»`} /> : <p className="text-sm">Elige la columna que contiene los números de serie para compararla con Inventario.</p>}
    </div>
  );
}

function DocumentDetail({ data }) {
  const values = useMemo(() => data.identifiers.map((value, i) => ({ row: i + 1, value })), [data.identifiers]);
  return (
    <div className="space-y-4">
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-[hsl(var(--muted)/0.5)] p-3 text-xs leading-relaxed">{data.text.slice(0, 4000)}{data.text.length > 4000 || data.truncated ? "\n…" : ""}</pre>
      {values.length ? (
        <>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{fmt(values.length)} posibles identificadores encontrados en el texto (por ejemplo {data.identifiers.slice(0, 3).join(", ")}).</p>
          <HomeSerialCompare values={values} sourceLabel="los identificadores del documento" rowLabel="N.º" />
        </>
      ) : <p className="text-sm text-[hsl(var(--muted-foreground))]">El texto no contiene valores con forma de número de serie.</p>}
    </div>
  );
}

// Images and scanned PDFs: no OCR here. The only path is the explicit save to Archivos.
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
      <p className="text-sm">
        {data.scanned ? "Este PDF no tiene texto: parece un escaneo." : "Las imágenes no se leen automáticamente."}{" "}
        {data.contentIntelligence
          ? "Para reconocer su texto, guárdalo en Archivos; el reconocimiento de texto de Runly lo procesará ahí y podrás buscar en Inventario los números de serie reconocidos."
          : "El reconocimiento de texto no está disponible en este momento; puedes guardarlo en Archivos para procesarlo después."}
      </p>
      <Button type="button" variant="outline" className="gap-2" disabled={saving} onClick={save}>
        {saving ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Save size={15} aria-hidden />} Guardar en Archivos y reconocer
      </Button>
      </>)}
    </div>
  );
}

export default function HomeAttachmentWorkspace({ work, onChange, onClose }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [states, setStates] = useState({});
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

  async function processOne(entry) {
    const ctrl = new AbortController();
    controllers.current.set(entry.id, ctrl);
    set(entry.id, { status: "processing", error: null });
    try {
      const data = await runly.home.inspectAttachment(entry.file, token, ctrl.signal);
      if (!ctrl.signal.aborted) set(entry.id, { status: "done", data });
    } catch (err) {
      if (!ctrl.signal.aborted) set(entry.id, { status: "error", error: err?.message ?? "No se pudo leer el archivo." });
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
    const files = work.files.filter((f) => f.id !== id);
    setStates(({ [id]: _gone, ...rest }) => rest);
    if (files.length) onChange({ ...work, files }); else onClose();
  }

  const pending = work.files.some((f) => !["done", "processing"].includes(states[f.id]?.status));
  const current = work.files.find((f) => f.id === selected);
  const st = current ? states[current.id] : null;

  return (
    <motion.section variants={fadeRise} initial="hidden" animate="show" aria-labelledby="home-files-title" className="fluid-glass mt-4 w-full rounded-[1.75rem] p-4 text-left md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Archivos adjuntos · no se guardan ni se envían a ningún asistente</p>
          <h2 id="home-files-title" className="mt-1 text-2xl font-semibold tracking-tight">{work.files.length === 1 ? work.files[0].file.name : `${work.files.length} archivos`}</h2>
        </div>
        <Button type="button" variant="ghost" size="sm" className="shrink-0 gap-1.5" aria-label="Volver a Inicio" onClick={onClose}><ArrowLeft size={15} aria-hidden /> Inicio</Button>
      </div>

      <ul className="mt-4 flex flex-wrap gap-2" aria-label="Archivos">
        {work.files.map((f) => {
          const kind = kindOf(f.file.name);
          const Icon = ICONS[kind] ?? FileText;
          const s = states[f.id]?.status ?? "pending";
          return (
            <li key={f.id} className={cn("flex items-center gap-2 rounded-full py-1 pl-1 pr-1.5", f.id === selected ? "bg-(--brand-primary)/12" : "fluid-glass")}>
              <button type="button" onClick={() => setSelected(f.id)} aria-current={f.id === selected || undefined} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-full pl-1 text-left">
                {urls.get(f.id) ? <img src={urls.get(f.id)} alt="" className="h-8 w-8 rounded-full object-cover" /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[hsl(var(--muted))]"><Icon size={15} aria-hidden /></span>}
                <span className="min-w-0">
                  <span className="block max-w-48 truncate text-sm font-medium">{f.file.name}</span>
                  <span className={cn("block text-[11px]", s === "error" ? "text-[hsl(var(--destructive))]" : "text-[hsl(var(--muted-foreground))]")}>
                    {formatBytes(f.file.size)} · {STATUS[s]}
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
        ) : st.status === "error" ? (
          <ErrorState title="No se pudo leer el archivo" description={st.error} showReport={false} onRetry={() => processOne(current)} />
        ) : st.data.kind === "sheet" ? (
          <SheetDetail key={current.id} data={st.data} />
        ) : st.data.kind === "image" || st.data.scanned ? (
          <NeedsRecognition key={current.id} entry={current} data={st.data} url={urls.get(current.id)} />
        ) : (
          <DocumentDetail key={current.id} data={st.data} />
        )}
      </div>
    </motion.section>
  );
}
