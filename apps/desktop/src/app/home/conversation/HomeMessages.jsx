// Renderers of the typed Home messages (Home 3 Block B). Each kind has its own controlled renderer; nothing stored is
// rendered as HTML. Historical answers never re-run on their own: a result shows what it counted when it was asked
// (its receipt) and re-reads the figures, with the reader's current permissions, only when the person opens it.
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowDownToLine, ChevronDown, CornerDownRight, CornerUpLeft, FileWarning, Globe, Loader2, Lock, RotateCcw, ScanText, Sparkles, Square, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button, MiraiAvatar, cn } from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";
import { FileTypeIcon, fileTypeStyle } from "../../../components/FileTypeIcon";
import { formatBytes } from "../../../lib/universal/query/attachments";
import { describePlan, sourceOfPlan } from "../../../lib/universal/query/grammar";
import { ENTITY_TYPE_BY_VALUE } from "../../../modules/runly.chat/lib/entityReferenceTypes";
import { saveBlob } from "../../../modules/runly.inventory/lib/save-blob";
import { HomeTempRecognition } from "../HomeTempRecognition";
import { filesFor, restoreFiles } from "./tabFiles";
import { isFreshReply } from "./useHomeConversation";
import { SearchMessage } from "./HomeSearchMessage";
import { MiraiRichBody } from "../../../modules/runly.chat/components/MiraiRichBody";
import { MiraiProposalCard } from "../../../modules/runly.chat/components/MiraiProposalCard";
import { useMiraiProposal } from "../../../modules/runly.chat/hooks/useMiraiProposal";
import { useHomeConversationContext } from "./context";
import { FragmentBar, MessageActions, useSelectedText } from "./MessageActions";

const HomeQueryWorkspace = lazy(() => import("../HomeQueryWorkspace"));
const ResultSetCard = lazy(() => import('../ResultSetCard'));
const ReconciliationCard = lazy(() => import("../../../modules/runly.chat/components/ReconciliationCard").then((m) => ({ default: m.ReconciliationCard })));
const HomeAttachmentWorkspace = lazy(() => import("../HomeAttachmentWorkspace"));
const HomeRecordWorkspace = lazy(() => import("../HomeRecordWorkspace"));
const ClarifyLazy = lazy(() => import("../HomeQueryWorkspace").then((m) => ({ default: m.Clarify })));

const when = (iso) => (iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) : "");
const Fallback = () => <div className="fluid-glass h-40 w-full rounded-[1.75rem]" aria-busy="true" />;
const withoutPresent = ({ present: _p, ...rest }) => rest;

// Who answered: Runly (deterministic, no model) or MirAI (generative). Never shown the other way around.
export function OriginBadge({ origin }) {
  const mirai = origin === "mirai";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", mirai ? "bg-violet-500/10 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200" : "bg-[hsl(var(--foreground)/0.06)] text-[hsl(var(--foreground)/0.8)]")}>
      {mirai ? <Sparkles size={11} aria-hidden /> : <Zap size={11} aria-hidden />} {mirai ? "MirAI" : "Runly"}
    </span>
  );
}

function Bubble({ children }) {
  return <div className="fluid-glass max-w-[min(42rem,100%)] rounded-[1.25rem] px-4 py-3 text-sm leading-relaxed text-[hsl(var(--foreground))]">{children}</div>;
}

function FileChips({ files }) {
  return (
    <ul className="mt-2 flex flex-wrap justify-end gap-1.5" aria-label="Archivos adjuntos">
      {files.map((f) => (
        <li key={f.refId} className="flex items-center gap-1.5 rounded-full bg-[hsl(var(--background)/0.6)] py-0.5 pl-0.5 pr-2.5 text-xs">
          <span className={cn("flex h-6 w-6 items-center justify-center rounded-full", fileTypeStyle(null, f.name).tile)}><FileTypeIcon name={f.name} size={12} /></span>
          <span className="max-w-44 truncate">{f.name}</span>
          <span className="text-[hsl(var(--muted-foreground))]">{formatBytes(f.bytes)}</span>
        </li>
      ))}
    </ul>
  );
}

// The person's own turn, right-aligned. Pending turns show their state; a failed one offers retry with the same key.
// CX3: the message a turn replied to. Opens it when it is on screen; a deleted or no-longer-visible one says so and
// shows nothing of it (the server already removed the fragment).
const REF_AUTHOR = { user: "Tú", mirai: "MirAI", runly: "Runly" };
function RefQuote({ quote }) {
  const target = () => document.getElementById(`hm-${quote.messageId}`);
  const text = quote.unavailable ? "Mensaje no disponible" : quote.part?.text ?? quote.excerpt ?? "Mensaje anterior";
  return (
    <button
      type="button"
      disabled={quote.unavailable}
      onClick={() => {
        const el = target();
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        else toast.info("Ese mensaje está más arriba: usa «Ver mensajes anteriores».");
      }}
      className="flex max-w-[min(36rem,92%)] cursor-pointer items-center gap-1.5 rounded-xl border-l-2 border-[hsl(var(--foreground)/0.25)] bg-[hsl(var(--foreground)/0.05)] px-2.5 py-1 text-left text-xs text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] disabled:cursor-default"
    >
      <CornerUpLeft size={12} className="shrink-0" aria-hidden />
      <span className="min-w-0 truncate"><span className="font-medium text-[hsl(var(--foreground))]">{REF_AUTHOR[quote.author] ?? "Mensaje"}</span> · {text}</span>
    </button>
  );
}

export function UserMessage({ message, pending, onRetry, onCancel }) {
  const files = message.home?.kind === "attachments" ? message.home.files : [];
  const conv = useHomeConversationContext();
  const stored = !pending && !message.pending;
  return (
    <div className="group/msg flex flex-col items-end gap-1">
      {message.home?.ref && <RefQuote quote={message.home.ref} />}
      <div className={cn("max-w-[min(36rem,92%)] rounded-[1.25rem] rounded-br-md bg-(--brand-primary-text) px-4 py-2.5 text-sm text-white", pending?.status === "sending" && "opacity-80")}>
        <p className="whitespace-pre-wrap break-words">{message.body || (files.length ? "Archivos adjuntos" : "")}</p>
      </div>
      {files.length > 0 && <FileChips files={files} />}
      {message.home?.kind === "mirai" && !pending && <span className="flex items-center gap-1 text-[11px] text-[hsl(var(--muted-foreground))]"><Sparkles size={11} aria-hidden /> Para MirAI</span>}
      {stored && message.body && (
        <MessageActions
          align="end"
          text={message.body}
          fileName="mensaje"
          onReply={conv?.onReply ? () => conv.onReply({ messageId: message.id, author: "user", kind: message.home?.kind ?? "text", excerpt: message.body.slice(0, 140) }) : null}
        />
      )}
      {pending?.status === "sending" && message.home?.kind !== "mirai" && (
        <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]" role="status">
          <Loader2 size={12} className="animate-spin" aria-hidden /> {message.home?.kind === "query" ? "Consultando..." : message.home?.kind === "search" ? "Buscando..." : message.home?.kind === "mirai" ? "MirAI está pensando..." : "Enviando..."}
          <button type="button" onClick={onCancel} className="cursor-pointer underline-offset-2 hover:underline">Cancelar</button>
        </p>
      )}
      {pending?.status === "failed" && (
        <p className="flex flex-wrap items-center justify-end gap-2 text-xs text-[hsl(var(--destructive))]" role="alert">
          <AlertCircle size={12} aria-hidden /> {pending.error}
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={onRetry}><RotateCcw size={12} aria-hidden /> Reintentar</Button>
          <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={onCancel}><X size={12} aria-hidden /> Descartar</Button>
        </p>
      )}
    </div>
  );
}

// Block E1: a MirAI answer while it is being produced. Real stages only (what the server is doing), the text as it
// arrives (plain text, painted once per frame by the hook), "Detener". A stopped answer is not stored: it stays here,
// marked, with "Reintentar" (same turn) and "Descartar".
const STAGE_TEXT = { understanding: "Entendiendo la pregunta", web: "Buscando en internet", context: "Reuniendo el contexto", thinking: "Pensando la respuesta", writing: "Escribiendo" };
const TOOL_TEXT = { show_query_result: "Consultando datos", show_records: "Buscando registros", read_home_document: "Leyendo el documento", use_module: "Abriendo un módulo", web_search: "Buscando en internet" };
export function LiveAnswer({ pending, onStop, onRetry, onDiscard }) {
  const live = pending.live ?? {};
  const stopped = pending.status === "stopped";
  const writing = Boolean(live.text);
  const label = live.stage === "tool" ? TOOL_TEXT[live.tool] ?? "Revisando datos" : STAGE_TEXT[live.stage] ?? "Enviando";
  return (
    <div className="flex w-full flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
        <MiraiAvatar size={22} animated={!stopped} state={stopped ? "idle" : writing ? "idle" : "thinking"} />
        {stopped ? <span>Respuesta detenida, no se guardó.</span> : <span role="status" aria-live="polite">{label}...</span>}
      </div>
      {writing && <Bubble><p className={cn("whitespace-pre-wrap break-words", stopped && "text-[hsl(var(--muted-foreground))]")}>{live.text}</p></Bubble>}
      {stopped ? (
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" variant="outline" size="sm" className="gap-1" onClick={onRetry}><RotateCcw size={13} aria-hidden /> Reintentar</Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1" onClick={onDiscard}><X size={13} aria-hidden /> Descartar</Button>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onStop}><Square size={12} aria-hidden /> Detener</Button>
      )}
    </div>
  );
}

// Files never go to the server: while this tab has them they open here. After a reload, Excel and CSV kept for this work
// session (45 min, this browser only) open again; otherwise the message asks to attach them again.
export function AttachmentsBlock({ message, conversationId = null }) {
  const refs = message.home.files.map((f) => f.refId);
  const [work, setWork] = useState(() => {
    const files = filesFor(refs);
    return files ? { kind: "files", files } : null;
  });
  const [restoring, setRestoring] = useState(!work);
  const refKey = refs.join(",");
  useEffect(() => {
    if (work) return undefined;
    let live = true;
    restoreFiles(refKey.split(",")).then((files) => { if (live && files) setWork({ kind: "files", files }); }).catch(() => {}).finally(() => { if (live) setRestoring(false); });
    return () => { live = false; };
  }, [refKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!work && restoring) return <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]"><Loader2 size={12} className="animate-spin" aria-hidden /> Buscando los archivos en esta pestaña...</p>;
  if (!work) {
    return (
      <div className="flex items-start gap-2 text-sm text-[hsl(var(--muted-foreground))]">
        <FileWarning size={15} className="mt-0.5 shrink-0" aria-hidden />
        <p>Los archivos no se guardan en la conversación. Para volver a leer {message.home.files.length === 1 ? "este archivo (Excel, CSV o documento)" : "estos archivos"}, adjúntalos de nuevo.</p>
      </div>
    );
  }
  if (!work.files.length) return <p className="text-sm text-[hsl(var(--muted-foreground))]">Quitaste los archivos de esta vista.</p>;
  return <Suspense fallback={<Fallback />}><HomeAttachmentWorkspace work={work} onChange={setWork} conversationId={conversationId} /></Suspense>;
}

// CX4: a row or group of a result the person points at, as the reference part (their own quote of what they see).
export const rowReference = (message, author, title) => (row) => ({
  messageId: message.id, author, kind: message.home?.kind, title, excerpt: row.text, part: { kind: row.kind, text: row.text.slice(0, 600) },
});

function ResultMessage({ message, sources, onContinueFrom, onMirai, intent }) {
  const { session } = useAuth();
  const conv = useHomeConversationContext();
  const home = message.home;
  const fresh = isFreshReply(message.clientKey);
  const [open, setOpen] = useState(fresh);
  const [work, setWork] = useState(() => ({ plan: { ...home.plan, ...(home.presentation ? { present: home.presentation } : {}) }, text: "" }));
  const [busy, setBusy] = useState(false);
  const source = sourceOfPlan(home.plan, sources);
  const title = describePlan(home.plan, source);
  const at = when(home.receipt?.at);

  // "Regenerar": an explicit new export of a past request, checked again by the server with today's permissions.
  async function regenerate() {
    setBusy(true);
    try {
      const target = intent.action === "report" ? "table" : home.receipt?.kind === "list" ? "records" : "table";
      const format = intent.action === "report" ? "pdf" : intent.format ?? "xlsx";
      const { blob, headers } = await runly.home.exportQuery({ plan: withoutPresent(home.plan), format, target, title }, session?.access_token);
      saveBlob(blob, /filename="([^"]+)"/.exec(headers.get("Content-Disposition") ?? "")?.[1] ?? `consulta.${format}`);
      toast.success("Exportación generada de nuevo con los datos actuales.");
    } catch (err) {
      toast.error(err?.message ?? "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }

  const reply = conv?.onReply && !home.restricted ? (part) => conv.onReply({ messageId: message.id, author: "runly", kind: "result", title, plan: work.plan, excerpt: message.body.slice(0, 140), ...(part ? { part: part.part, excerpt: part.excerpt } : {}) }) : null;
  const onRowReference = reply ? (row) => reply(rowReference(message, "runly", title)(row)) : null;
  const actions = (
    <div className="flex flex-wrap items-center gap-1.5">
      {!home.restricted && <MessageActions className="[@media(hover:hover)]:opacity-100" text={message.body} fileName="resultado" onReply={reply ? () => reply(null) : null} />}
      <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => onContinueFrom(work.plan, title)}><CornerDownRight size={14} aria-hidden /> Continuar desde aquí</Button>
      {intent?.action && !fresh && (
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={busy} onClick={regenerate}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ArrowDownToLine size={14} aria-hidden />} Regenerar {intent.action === "report" ? "informe" : "exportación"}
        </Button>
      )}
    </div>
  );

  // Block C: counts of then are shown only to who could see them then; otherwise nothing of them, and current figures
  // only through a new query with today's permissions (when the source is still available).
  if (home.restricted && !open) {
    return (
      <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]"><OriginBadge origin="runly" /> Consulta · {source?.label ?? "Runly"}</div>
        <p className="mt-1.5 flex items-center gap-2 text-sm font-medium"><Lock size={14} aria-hidden /> Resultado restringido</p>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          {home.restricted === "unavailable"
            ? "Ya no tienes acceso a esta fuente, así que esta respuesta no se muestra."
            : "Tus permisos cambiaron desde que se hizo esta consulta: las cifras de entonces no se muestran. Puedes consultarla de nuevo con tus permisos actuales."}
        </p>
        {home.restricted !== "unavailable" && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}><ChevronDown size={14} aria-hidden /> Ver con cifras actuales</Button>
          </div>
        )}
      </div>
    );
  }
  if (!open) {
    return (
      <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]"><OriginBadge origin="runly" /> Consulta · {source?.label ?? "Runly"}</div>
        <p className="mt-1.5 text-base font-semibold tracking-[-0.01em] text-[hsl(var(--foreground))]">{title}</p>
        <p className="mt-1 text-sm text-[hsl(var(--foreground))]">{message.body}</p>
        <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Cifras del {at}; se guardó la consulta, no los registros. Al abrirla se cuenta de nuevo con tus permisos actuales.</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}><ChevronDown size={14} aria-hidden /> Ver con cifras actuales</Button>
          {actions}
        </div>
      </div>
    );
  }
  const note = fresh
    ? <span>Consultado {at}</span>
    : home.restricted
      ? <span><span className="font-medium text-[hsl(var(--foreground))]">Actualizado ahora</span> con tus permisos actuales.</span>
      : <span><span className="font-medium text-[hsl(var(--foreground))]">Actualizado ahora.</span> Al consultar ({at}): {message.body}</span>;
  return (
    <div className="w-full space-y-2">
      <Suspense fallback={<Fallback />}>
        <HomeQueryWorkspace work={work} onChange={setWork} freshKey={fresh ? message.clientKey : null} note={note} onMirai={onMirai} onRowReference={onRowReference} compact />
      </Suspense>
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        {!fresh && <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Contraer</Button>}
        {actions}
      </div>
    </div>
  );
}

function ClarifyMessage({ message, sources, onSend, onMirai }) {
  const home = message.home;
  const source = sourceOfPlan(home.plan, sources);
  const labels = (ids) => home.ambiguities.flatMap((a) => a.options).filter((o) => ids[o.filterKey] === o.id).map((o) => `${o.dimension}: ${o.label}`);
  return (
    <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
      <div className="mb-3 flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]"><OriginBadge origin="runly" /> Aclaración · {source?.label ?? "Runly"}</div>
      <Suspense fallback={null}>
        <ClarifyLazy
          data={home}
          source={source}
          onResolve={(ids) => onSend({ text: labels(ids).join(", ") || "Consultar", user: { kind: "query", plan: { ...home.plan, filters: { ...home.plan.filters, ...ids } }, continuation: false } })}
          onMirai={onMirai}
        />
      </Suspense>
    </div>
  );
}

function RecordMessage({ message }) {
  const { entityType, recordId } = message.home;
  const [open, setOpen] = useState(() => isFreshReply(message.clientKey));
  const label = ENTITY_TYPE_BY_VALUE[entityType]?.label ?? "Registro";
  if (open) return <Suspense fallback={<Fallback />}><HomeRecordWorkspace work={{ entityType, recordId }} /></Suspense>;
  return (
    <div className="fluid-glass flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-[1.5rem] p-4">
      <OriginBadge origin="runly" />
      <p className="min-w-0 flex-1 text-sm">Ficha de {label.toLowerCase()}. Se muestra con tus permisos actuales.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Ver ficha</Button>
    </div>
  );
}

function DocumentMessage({ message }) {
  const home = message.home;
  const expired = home.expiresAt && new Date(home.expiresAt).getTime() <= Date.now();
  const [open, setOpen] = useState(false);
  return (
    <div className="fluid-glass w-full rounded-[1.5rem] p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]"><OriginBadge origin="runly" /> Reconocimiento temporal</div>
      <p className="mt-1.5 flex items-center gap-2 text-sm font-medium"><ScanText size={15} aria-hidden /> {home.name ?? "Documento"}</p>
      {expired || !home.jobId ? (
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">El texto reconocido expiró y no se guardó. Vuelve a adjuntar el archivo para reconocerlo de nuevo.</p>
      ) : open ? (
        <div className="mt-3"><HomeTempRecognition resumeJobId={home.jobId} name={home.name} /></div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Ver texto</Button>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Disponible en esta pestaña hasta {when(home.expiresAt)}; no se guarda en Archivos ni sobrevive al cerrar sesión.</p>
        </div>
      )}
    </div>
  );
}

// A result card MirAI showed: its recipe, re-run with the reader's permissions when opened (never stored rows).
function AnswerResult({ result, sources, open: startOpen, onContinueFrom, onMirai, onRowReference }) {
  const [open, setOpen] = useState(startOpen);
  const [work, setWork] = useState(() => ({ plan: result.plan, text: "" }));
  const source = sourceOfPlan(result.plan, sources);
  const continueBtn = <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => onContinueFrom(work.plan, result.title)}><CornerDownRight size={14} aria-hidden /> Continuar desde aquí</Button>;
  if (open) {
    return (
      <div className="w-full space-y-2">
        <Suspense fallback={<Fallback />}>
          <HomeQueryWorkspace work={work} onChange={setWork} note={<span>Tarjeta de MirAI · cifras actuales con tus permisos</span>} onMirai={onMirai} onRowReference={onRowReference} compact />
        </Suspense>
        <div className="flex flex-wrap items-center gap-1.5 px-1"><Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Contraer</Button>{continueBtn}</div>
      </div>
    );
  }
  return (
    <div className="w-full rounded-[1.25rem] border border-[hsl(var(--border))] p-3">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{source?.label ?? "Consulta"}</p>
      <p className="mt-0.5 text-sm font-medium">{result.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}><ChevronDown size={14} aria-hidden /> Ver con cifras actuales</Button>
        {continueBtn}
      </div>
    </div>
  );
}

// Block E2: what MirAI read in a photo, in three labelled groups. Recognized data comes with where it was seen;
// deductions and what could not be verified are never presented as data. Nothing here creates a record.
function VisionGroup({ title, tone, items, render }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className={cn("text-[11px] font-semibold uppercase tracking-wide", tone)}>{title}</p>
      <ul className="mt-1 space-y-1">{items.map((it, i) => <li key={i} className="text-sm">{render(it)}</li>)}</ul>
    </div>
  );
}
function VisionCard({ card }) {
  return (
    <div className="w-full max-w-2xl space-y-3 rounded-[1.25rem] border border-[hsl(var(--border))] p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
        <ScanText size={13} aria-hidden /> Lectura de {card.images?.length > 1 ? "las imágenes" : "la imagen"}{card.images?.length ? `: ${card.images.join(", ")}` : ""}
        {card.needsReview && <span className="rounded-full bg-amber-500/12 px-2 py-0.5 font-medium text-amber-800 dark:text-amber-200">Revisar antes de usar</span>}
      </div>
      {card.summary && <p className="text-sm">{card.summary}</p>}
      <VisionGroup title="Reconocido en la imagen" tone="text-emerald-700 dark:text-emerald-300" items={card.recognized} render={(r) => <><span className="font-medium">{r.field}:</span> {r.value} <span className="text-xs text-[hsl(var(--muted-foreground))]">({r.evidence})</span></>} />
      <VisionGroup title="Deducido, no leído" tone="text-sky-700 dark:text-sky-300" items={card.inferred} render={(r) => <><span className="font-medium">{r.field}:</span> {r.value} <span className="text-xs text-[hsl(var(--muted-foreground))]">({r.reason})</span></>} />
      <VisionGroup title="No verificable" tone="text-amber-700 dark:text-amber-300" items={card.unverifiable} render={(r) => <><span className="font-medium">{r.field}:</span> <span className="text-[hsl(var(--muted-foreground))]">{r.reason}</span></>} />
      <p className="text-xs text-[hsl(var(--muted-foreground))]">MirAI no crea ni modifica registros con esta lectura; si la usas, revísala en el módulo.</p>
    </div>
  );
}

// MirAI's generative answer in a Home conversation: its text, the cards it showed and the records it linked.
// Block E4: the report keeps MirAI's text apart from the figures, which the server computes again (no AI call).
function ReportButton({ conversationId, messageId }) {
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const { blob, headers } = await runly.home.conversations.report(conversationId, messageId, session?.access_token);
      saveBlob(blob, /filename="([^"]+)"/.exec(headers.get("Content-Disposition") ?? "")?.[1] ?? "informe-mirai.pdf");
    } catch (err) {
      toast.error(err?.message ?? "No se pudo generar el informe.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={busy} onClick={download}>
      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ArrowDownToLine size={14} aria-hidden />} Descargar informe
    </Button>
  );
}

// A MirAI action proposal; bulk ones also let the person review the frozen selection with the existing ResultSet card.
function HomeProposal({ proposalId, conversationId }) {
  const { data } = useMiraiProposal(proposalId);
  const [open, setOpen] = useState(false);
  const resultSetId = data?.preview?.resultSetId;
  return (
    <div className="flex w-full max-w-md flex-col items-start gap-1">
      <MiraiProposalCard proposalId={proposalId} conversationId={conversationId} className="" />
      {resultSetId && <Button type="button" variant="ghost" size="sm" onClick={() => setOpen((v) => !v)}>{open ? "Ocultar equipos" : "Revisar equipos"}</Button>}
      {resultSetId && open && <div className="w-full"><Suspense fallback={<Fallback />}><ResultSetCard resultSetId={resultSetId} conversationId={conversationId} title="Equipos de la propuesta" /></Suspense></div>}
    </div>
  );
}

function AnswerMessage({ message, sources, onContinueFrom, onMirai, conversationId }) {
  const home = message.home;
  const fresh = isFreshReply(message.clientKey);
  const [record, setRecord] = useState(null);
  const conv = useHomeConversationContext();
  const bodyRef = useRef(null);
  const [selected, clearSelected] = useSelectedText(bodyRef);
  const canReply = Boolean(conv?.onReply) && !home.restricted;
  const reply = (extra = {}) => conv.onReply({ messageId: message.id, author: "mirai", kind: "answer", excerpt: message.body.slice(0, 140), ...extra });
  const labelOf = (module) => (sources ?? []).find((s) => s.module === module)?.label ?? module;
  const consulted = [...new Set([...(home.uses ?? []).map((u) => labelOf(u.module)), ...(home.route === "live" ? ["Internet"] : [])])];
  return (
    <div className="group/msg flex w-full flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
        <OriginBadge origin="mirai" />
        {home.route === "live" && <span className="inline-flex items-center gap-1"><Globe size={11} aria-hidden /> Con información de internet</span>}
        {home.restricted && <span className="inline-flex items-center gap-1"><Lock size={11} aria-hidden /> Restringida</span>}
      </div>
      <Bubble>{home.restricted ? <p className="whitespace-pre-wrap break-words text-[hsl(var(--muted-foreground))]">{message.body}</p> : <div ref={bodyRef} className="min-w-0 break-words"><MiraiRichBody text={message.body} /></div>}</Bubble>
      {canReply && (
        <FragmentBar
          text={selected}
          onClear={clearSelected}
          onReply={() => { reply({ excerpt: selected, part: { kind: "text", text: selected } }); clearSelected(); }}
          onAskMirai={conv.miraiAvailable ? () => { reply({ excerpt: selected, part: { kind: "text", text: selected }, askMirai: true }); clearSelected(); } : null}
        />
      )}
      {home.proposalId && !home.restricted && <HomeProposal proposalId={home.proposalId} conversationId={conversationId} />}
      {!home.restricted && (
        <MessageActions
          text={message.body}
          markdown
          fileName="respuesta-mirai"
          sources={consulted}
          onReply={canReply ? () => reply() : null}
          onRegenerate={conv?.onRegenerate ? () => conv.onRegenerate(message.id) : null}
        />
      )}
      {(home.vision ?? []).map((card, i) => <VisionCard key={`${message.id}:v${i}`} card={card} />)}
      {(home.results ?? []).map((r, i) => r.resultSetId?<Suspense key={`${message.id}:${i}`} fallback={<Fallback/>}><ResultSetCard resultSetId={r.resultSetId} conversationId={conversationId} title={r.title} onContinue={onContinueFrom}/></Suspense>:<AnswerResult key={`${message.id}:${i}`} result={r} sources={sources} open={fresh && i === 0} onContinueFrom={onContinueFrom} onMirai={onMirai} onRowReference={canReply ? (row) => reply(rowReference(message, "mirai", r.title)(row)) : null} />)}
      {!home.restricted && (home.reconciliations ?? []).map((r) => <Suspense key={`${message.id}:${r.alias}`} fallback={<Fallback/>}><ReconciliationCard block={{ alias: r.alias, conversationId }} /></Suspense>)}
      {(home.records ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {home.records.map((r) => (
            <Button key={r.recordId} type="button" variant="outline" size="sm" onClick={() => setRecord(record?.recordId === r.recordId ? null : r)}>
              Ver ficha de {(ENTITY_TYPE_BY_VALUE[r.entityType]?.label ?? "registro").toLowerCase()}
            </Button>
          ))}
        </div>
      )}
      {record && <div className="w-full"><Suspense fallback={<Fallback />}><HomeRecordWorkspace work={record} /></Suspense></div>}
      {conversationId && (home.results ?? []).length > 0 && !home.restricted && <ReportButton conversationId={conversationId} messageId={message.id} />}
    </div>
  );
}

// Copy and reply for Runly's deterministic replies (search, record card, recognized document): the body is their own
// description (never hits or recognized text, which are read live).
function SimpleActions({ message }) {
  const conv = useHomeConversationContext();
  return (
    <MessageActions
      text={message.body}
      fileName={message.home.kind}
      onReply={conv?.onReply ? () => conv.onReply({ messageId: message.id, author: "runly", kind: message.home.kind, excerpt: message.body.slice(0, 140) }) : null}
    />
  );
}

// One assistant message, by kind. intent: the export/report the person asked for in the matching turn.
export function AssistantMessage({ message, sources, onSend, onContinueFrom, onMirai, intent, conversationId }) {
  const home = message.home ?? { kind: "unsupported" };
  if (home.kind === "result"&&home.resultSetId&&!home.restricted)return <Suspense fallback={<Fallback/>}><ResultSetCard resultSetId={home.resultSetId} conversationId={conversationId} title={message.body} onContinue={onContinueFrom}/></Suspense>;
  if (home.kind === "result") return <ResultMessage message={message} sources={sources} onContinueFrom={onContinueFrom} onMirai={onMirai} intent={intent} />;
  if (home.kind === "answer") return <AnswerMessage message={message} sources={sources} onContinueFrom={onContinueFrom} onMirai={onMirai} conversationId={conversationId} />;
  if (home.kind === "clarify") return <ClarifyMessage message={message} sources={sources} onSend={onSend} onMirai={onMirai} />;
  if (["record", "document", "search"].includes(home.kind)) {
    const Body = { record: RecordMessage, document: DocumentMessage, search: SearchMessage }[home.kind];
    return (
      <div className="group/msg flex w-full flex-col items-start gap-1">
        <Body message={message} onSend={onSend} />
        {home.kind !== "search" && <SimpleActions message={message} />}
      </div>
    );
  }
  if (home.kind === "error") {
    return (
      <div className="flex w-full max-w-2xl items-start gap-2 rounded-[1.25rem] border border-[hsl(var(--destructive)/0.3)] bg-[hsl(var(--destructive)/0.06)] px-4 py-3 text-sm" role="alert">
        <AlertCircle size={15} className="mt-0.5 shrink-0 text-[hsl(var(--destructive))]" aria-hidden />
        <p className="min-w-0 flex-1">{home.message ?? message.body}</p>
      </div>
    );
  }
  if (home.kind === "unsupported") return <Bubble><span className="text-[hsl(var(--muted-foreground))]">Este mensaje no se puede mostrar en esta versión.</span></Bubble>;
  return (
    <div className="flex flex-col items-start gap-1">
      <OriginBadge origin={home.origin} />
      <Bubble><p className="whitespace-pre-wrap break-words">{message.body}</p></Bubble>
    </div>
  );
}
