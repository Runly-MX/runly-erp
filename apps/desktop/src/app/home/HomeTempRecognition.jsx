// Text recognition of a file attached to the Home WITHOUT saving it to Archivos: the file goes to this instance's
// Content Intelligence worker as a temporary job (own tables, expires, never in Archivos or the permanent search) and the
// text comes back here. No AI provider is involved: when recognition is off the server says so and nothing else happens.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, ScanText, X } from "lucide-react";
import { Button, ErrorState } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { workSessionId } from "../../lib/universal/workSession";
import { HomeDocumentText } from "./HomeDocumentText";
import { HomeRecognizedValues } from "./HomeRecognizedValues";
import { useHomeConversationContext } from "./conversation/context";

const TERMINAL = ["done", "partial", "empty", "failed", "cancelled", "unsupported"];
const POLL_MS = 1500;
const startedFiles = new WeakSet();

const EXPLAIN = {
  empty: "No se encontró texto legible en el archivo.",
  failed: "No se pudo reconocer el texto de este archivo.",
  unsupported: "Este formato no admite reconocimiento de texto.",
  cancelled: "El reconocimiento se canceló.",
};

// In a Home conversation (Home 3) the job is referenced by a message: it is not discarded when this view unmounts, so a
// reload of the same tab finds it again (resumeJobId, without the file) until it expires or the person logs out.
export function HomeTempRecognition({ file = null, name = file?.name, refId = null, resumeJobId = null, label = "Reconocer texto", hint, onResult, autoStart = false }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const conv = useHomeConversationContext();
  const [phase, setPhase] = useState(resumeJobId ? "running" : "idle"); // idle | uploading | running | finished | error | expired
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const ctrl = useRef(null);
  const jobId = useRef(resumeJobId);
  const keep = Boolean(conv);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  // Leaving (another file, back to Inicio, company switch, logout) discards the temporary job and its original.
  useEffect(() => () => {
    ctrl.current?.abort();
    if (jobId.current && !keep) runly.home.tempDiscard(jobId.current, workSessionId(), tokenRef.current).catch(() => {});
  }, [keep]);

  const start = useCallback(async () => {
    ctrl.current?.abort();
    if (jobId.current) runly.home.tempDiscard(jobId.current, workSessionId(), token).catch(() => {});
    jobId.current = null;
    ctrl.current = new AbortController();
    setPhase("uploading");
    setError(null);
    try {
      const created = await runly.home.recognizeTemp(file, workSessionId(), token, ctrl.current.signal);
      jobId.current = created.data.id;
      setJob(created.data);
      setPhase("running");
      if (conv && refId) conv.onDocumentJob({ refId, name, jobId: created.data.id });
    } catch (err) {
      if (ctrl.current.signal.aborted) return;
      setError(err?.message ?? "No se pudo iniciar el reconocimiento.");
      setPhase("error");
    }
  }, [file, token, conv, refId, name]);

  // autoStart: the attachment itself is the request. Once per file and tab: after that the conversation's document
  // turn holds the job (resumeJobId), so a remount never uploads the same file again.
  useEffect(() => {
    if (!autoStart || !file || !token || resumeJobId || startedFiles.has(file)) return;
    startedFiles.add(file);
    start();
  }, [autoStart, file, token, resumeJobId, start]);

  useEffect(() => {
    if (phase !== "running" || !jobId.current) return undefined;
    let stopped = false;
    const tick = async () => {
      try {
        const out = (await runly.home.tempStatus(jobId.current, workSessionId(), tokenRef.current, ctrl.current?.signal)).data;
        if (stopped) return;
        setJob(out);
        if (TERMINAL.includes(out.state)) { setPhase("finished"); onResult?.(out); }
      } catch (err) {
        if (stopped || ctrl.current?.signal.aborted) return;
        if (err?.status === 404) { setPhase("expired"); return; }
        // A network hiccup is retried on the next tick; anything else is reported.
        if (![0, 502, 503, 504].includes(err?.status ?? 0) && !(err instanceof TypeError)) { setError(err?.message ?? "Se perdió la conexión con el reconocimiento."); setPhase("error"); }
      }
    };
    const timer = setInterval(tick, POLL_MS);
    tick();
    return () => { stopped = true; clearInterval(timer); };
  }, [phase, onResult]);

  async function cancel() {
    if (!jobId.current) { ctrl.current?.abort(); setPhase("idle"); return; }
    try { await runly.home.tempCancel(jobId.current, workSessionId(), token); } catch { /* it ends or expires on its own */ }
    setJob((j) => (j ? { ...j, state: "cancelled" } : j));
    setPhase("finished");
  }

  if (phase === "idle") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" className="gap-2" onClick={start}><ScanText size={15} aria-hidden /> {label}</Button>
        <p className="max-w-md text-xs text-[hsl(var(--muted-foreground))]">{hint ?? "Se lee en este servidor, sin guardarlo en Archivos. El texto desaparece al salir o en unos minutos."}</p>
      </div>
    );
  }
  if (phase === "uploading" || phase === "running") {
    const pct = Math.max(0, Math.min(100, Math.round(job?.progress ?? 0)));
    return (
      <div role="status" aria-live="polite" className="space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Loader2 size={15} className="animate-spin" aria-hidden />
          <span>
            {phase === "uploading" ? "Enviando el archivo..." : job?.state === "pending" ? "En cola de reconocimiento..." : `Reconociendo texto${pct ? ` (${pct}%)` : ""}${job?.totalUnits ? ` · ${job.completedUnits}/${job.totalUnits} páginas` : ""}...`}
          </span>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={cancel}><X size={14} aria-hidden /> Cancelar</Button>
        </div>
        <div aria-hidden className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-[hsl(var(--muted))]">
          <div className="h-full origin-left rounded-full bg-(--brand-primary) transition-transform duration-500" style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
      </div>
    );
  }
  if (phase === "error") return <ErrorState title="No se pudo reconocer el texto" description={error} showReport={false} onRetry={file ? start : undefined} />;
  if (phase === "expired") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{file ? "El resultado temporal expiró." : "El resultado temporal expiró. Vuelve a adjuntar el archivo para reconocerlo de nuevo."}</p>
        {file && <Button type="button" variant="outline" size="sm" onClick={start}>Reconocer de nuevo</Button>}
      </div>
    );
  }
  const pages = (job?.pages ?? []).map((p) => ({ key: p.unit, label: p.reference || `Página ${p.unit}`, text: p.text, source: p.source, confidence: p.source === "ocr" ? p.confidence : null }));
  const hasText = pages.some((p) => p.text.trim());
  return (
    <div className="space-y-4">
      {job?.state === "partial" && <p className="text-sm text-amber-700 dark:text-amber-400">Solo se reconoció una parte del documento: revisa el texto antes de usarlo.</p>}
      {EXPLAIN[job?.state] && !hasText && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{EXPLAIN[job.state]}</p>
          {job.state !== "unsupported" && file && <Button type="button" variant="outline" size="sm" onClick={start}>Intentar de nuevo</Button>}
        </div>
      )}
      {hasText && (
        <>
          <HomeDocumentText name={name} pages={pages} />
          <HomeRecognizedValues pages={job.pages} />
        </>
      )}
    </div>
  );
}
