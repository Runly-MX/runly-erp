// Runly Bump lab diagnostics panel (F06-FRC). Rendered only when labDiagnosticsOn() (the device lab's runtime config);
// closed by default. Reads the collector and the audio stats at 2 Hz, never at 60 Hz, and changes nothing in the match.
// Export: one JSON with automatic measurements and, kept apart, what the tester wrote in the observations form.
import { useEffect, useRef, useState } from "react";
import { Activity, ClipboardCopy, Download, Mic, NotebookPen, X } from "lucide-react";
import { Button, SegmentedControl, TextareaField } from "@runly/ui";
import { deviceInfo } from "../diagnostics.js";
import { analysePcm, wavBytes } from "../pcmAnalysis.js";
import { runtimeConfig } from "../../../lib/runtimeConfig.js";

const SCALE = ["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }));
const QUESTIONS = [
  { key: "fluidity", label: "Fluidez (1 muy mala, 5 perfecta)", options: SCALE },
  { key: "heat", label: "Calentamiento percibido", options: [{ value: "none", label: "Nada" }, { value: "mild", label: "Leve" }, { value: "notable", label: "Notable" }, { value: "strong", label: "Fuerte" }] },
  { key: "visual", label: "Calidad visual", options: SCALE },
  { key: "touch", label: "Controles táctiles", options: [...SCALE, { value: "na", label: "No aplica" }] },
  { key: "warnings", label: "Claridad de las advertencias", options: SCALE },
  { key: "music", label: "Calidad de la música", options: SCALE },
  { key: "clicks", label: "Clics o cortes en el sonido", options: [{ value: "no", label: "No" }, { value: "unsure", label: "Dudoso" }, { value: "yes", label: "Sí" }] },
  { key: "identify", label: "Identificar a tu personaje", options: SCALE },
];
const STORE = "runly.bump.lab.observations";
const REC_SECONDS = 20;
const loadObs = () => { try { return JSON.parse(sessionStorage.getItem(STORE) ?? "null") ?? {}; } catch { return {}; } };
const fmt = (v, unit = "") => (v === null || v === undefined || v === "" ? "—" : `${v}${unit}`);
const db = (g) => (g > 0 && g < 1 ? `${(20 * Math.log10(g)).toFixed(1)} dB` : "0 dB");

function Row({ label, value }) {
  return <div className="flex items-baseline justify-between gap-3 text-xs"><dt className="text-white/60">{label}</dt><dd className="font-semibold tabular-nums text-white">{value}</dd></div>;
}
function Section({ title, rows }) {
  return <section className="flex flex-col gap-1"><h3 className="text-xs font-semibold uppercase tracking-wide text-white/70">{title}</h3><dl className="flex flex-col gap-0.5">{rows.map(([l, v]) => <Row key={l} label={l} value={v} />)}</dl></section>;
}

// diag: createDiagnostics(); getContext(): { run, graphics, simulation }; audio: the Bump audio engine.
export default function DiagPanel({ diag, getContext, audio, prefs }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(false);
  const [snap, setSnap] = useState(null);
  const [obs, setObs] = useState(loadObs);
  const [note, setNote] = useState(null);
  const audioRef = useRef(null);
  const [rec, setRec] = useState(null); // null | "on" | "analysing" | the last analysis
  const recGain = useRef(null); // deepest limiter gain seen by the 2 Hz reads while recording

  const audioSummary = async () => {
    const s = audio.stats(), w = await audio.limiterWindow?.();
    const m = s.music ?? {};
    return {
      format: s.load?.format ?? null, track: m.playing ?? null, context: s.state, voicesLogical: s.voices, voicesPhysical: s.physical, tails: s.tails, musicSources: m.sources ?? 0,
      limiter: s.limiter, outPeak: w?.outPeak ?? null, inPeak: w?.inPeak ?? null, minGain: w?.minGain ?? null, limitedShare: w?.frames ? +(w.limited / w.frames).toFixed(3) : null,
      ducked: Boolean(m.ducked), ducks: m.ducks ?? 0, masterVolume: prefs.volume, musicLevel: prefs.mix?.music ?? 1, effectsLevel: prefs.mix?.effects ?? 1,
      buffersMB: +(((s.decodedBytes ?? 0) + (m.decodedBytes ?? 0)) / 1048576).toFixed(1), latencyMs: s.latency,
    };
  };

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const tick = async () => {
      const ctx = getContext();
      diag.observeNet(ctx.run);
      const a = await audioSummary();
      audioRef.current = a;
      if (recGain.current !== null && a.minGain !== null) recGain.current = Math.min(recGain.current, a.minGain);
      if (alive) setSnap(diag.snapshot({ ...ctx, audio: a }));
    };
    tick();
    const t = setInterval(tick, 500);
    return () => { alive = false; clearInterval(t); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAnswer = (key, value) => setObs((o) => { const next = { ...o, [key]: value }; try { sessionStorage.setItem(STORE, JSON.stringify(next)); } catch { /* private mode */ } return next; });

  async function buildReport() {
    const ctx = getContext();
    diag.observeNet(ctx.run);
    const device = await deviceInfo();
    const unavailable = ["temperatura del dispositivo (ningún navegador la expone)", ...(device.battery ? [] : ["batería (este navegador no la expone)"])];
    return diag.report({
      ctx: { ...ctx, audio: audioRef.current ?? (await audioSummary()) },
      human: Object.keys(obs).length ? { ...obs, filledBy: "tester" } : null,
      env: { version: runtimeConfig.RUNLY_LAB_VERSION ?? null, sha: runtimeConfig.RUNLY_LAB_SHA ?? null, labId: runtimeConfig.RUNLY_LAB_ID ?? null, device, unavailable },
    });
  }
  async function exportJson() {
    const r = await buildReport();
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `runly-bump-sesion-${r.exportedAt.replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setNote("Informe descargado.");
  }
  // The limiter output (digital, before the device's DAC and speaker) for REC_SECONDS: a WAV to keep and its measurements
  // in the session events. The analysis runs once at the end and may cost one long frame.
  async function recordOutput() {
    if (rec === "on" || rec === "analysing") return;
    if (audio.record?.(true) !== true) { setNote("Grabación no disponible: activa el sonido (el limitador no está en marcha o el navegador no tiene AudioWorklet)."); return; }
    recGain.current = 1; setRec("on"); setNote(`Grabando ${REC_SECONDS} s de la salida…`);
    await new Promise((ok) => setTimeout(ok, REC_SECONDS * 1000));
    const r = await audio.record(false);
    setRec("analysing");
    await new Promise((ok) => setTimeout(ok, 50));
    const a = analysePcm(r.pcm, r.sampleRate), lat = audio.stats().latency;
    const result = { ...a, limiterMinGain: recGain.current, latency: lat ? { algorithmicMs: lat.lookaheadMs, deviceBaseMs: +lat.baseMs.toFixed(1), deviceOutputMs: +lat.outputMs.toFixed(1) } : null };
    recGain.current = null;
    diag.noteAudio({ kind: "recording", ...result });
    const url = URL.createObjectURL(new Blob([wavBytes(r.pcm, r.sampleRate)], { type: "audio/wav" }));
    const link = document.createElement("a"); link.href = url; link.download = `runly-bump-salida-${new Date().toISOString().replace(/[:.]/g, "-")}.wav`;
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    setRec(result); setNote("Grabación descargada; sus medidas van en el informe.");
  }
  async function copyJson() {
    try { await navigator.clipboard.writeText(JSON.stringify(await buildReport(), null, 2)); setNote("Informe copiado al portapapeles."); } catch { setNote("No se pudo copiar; usa Descargar."); }
  }

  if (!open) {
    return <button type="button" className="bump-icon-btn bump-diag-toggle" onClick={() => setOpen(true)} aria-label="Mostrar diagnóstico del laboratorio" data-testid="bump-diag-toggle"><Activity size={18} aria-hidden /></button>;
  }
  const g = snap?.graphics ?? {}, sim = snap?.simulation ?? {}, n = snap?.network, a = snap?.audio ?? {};
  return (
    <aside className="bump-panel bump-diag flex flex-col gap-3 p-3" aria-label="Diagnóstico del laboratorio" data-testid="bump-diag">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Diagnóstico ({fmt(snap?.seconds, " s")})</h2>
        <button type="button" className="bump-icon-btn" onClick={() => setOpen(false)} aria-label="Ocultar diagnóstico"><X size={16} aria-hidden /></button>
      </header>
      <p className="text-[11px] text-white/60">Medido por este navegador en este dispositivo. Solo laboratorio.</p>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <Section title="Gráficos" rows={[["FPS actuales / promedio", `${fmt(g.fps)} / ${fmt(g.fpsAvg)}`], ["Cuadro p50 / p95 / p99", `${fmt(g.p50)} / ${fmt(g.p95)} / ${fmt(g.p99)} ms`], ["Cuadros largos (>50 ms)", fmt(g.longFrames)], ["Canvas interno", g.canvas ? `${g.canvas[0]}×${g.canvas[1]}` : "—"], ["DPR", fmt(g.dpr)], ["Calidad elegida / efectiva", `${fmt(g.qualitySelected)} / ${fmt(g.qualityEffective)}`], ["Nivel de rendimiento", fmt(g.tier)], ["Participantes", fmt(g.participants)], ["Render p95 (con efectos)", `${fmt(g.renderP95Ms)} ms`], ["Efectos", g.effects ? "activos" : "apagados"]]} />
        <Section title="Simulación" rows={[["Frecuencia", "60 Hz fija"], ["Actualización p95", `${fmt(sim.stepP95Ms)} ms`], ["Desfase (simulado/real)", fmt(sim.ratio)], ["Estado", fmt(sim.phase)], ["Ronda", fmt(sim.round)]]} />
        {n && <Section title="Multijugador" rows={[["Conexión", fmt(n.status)], ["RTT", `${fmt(n.rttMs)} ms`], ["Snapshots por segundo", fmt(n.snapshotsPerSecond)], ["Reconexiones", fmt(n.reconnects)], ["Correcciones de predicción", `${fmt(n.corrections)} (máx. ${fmt(n.correctionMax)})`], ["Confirmación media / máx.", `${fmt(n.ackAvgMs)} / ${fmt(n.ackMaxMs)} ms`], ["Último dato del servidor", `hace ${fmt(n.lastServerMsAgo)} ms`]]} />}
        <Section title="Audio" rows={[["Formato", fmt(a.format)], ["Pista", fmt(a.track)], ["AudioContext", fmt(a.context)], ["Voces lógicas / físicas", `${fmt(a.voicesLogical)} / ${fmt(a.voicesPhysical)}`], ["Fuentes de música", fmt(a.musicSources)], ["Pico de salida (0,5 s)", fmt(a.outPeak?.toFixed?.(3))], ["Limitador", a.limiter === "worklet" ? `activo ${a.limitedShare !== null ? `${Math.round(a.limitedShare * 100)} %` : ""}` : fmt(a.limiter)], ["Reducción máxima", a.minGain !== null ? db(a.minGain) : "—"], ["Ducking", a.ducked ? "bajando la música" : "inactivo"], ["Volumen / música / efectos", `${Math.round((a.masterVolume ?? 0) * 100)} / ${Math.round((a.musicLevel ?? 0) * 100)} / ${Math.round((a.effectsLevel ?? 0) * 100)} %`], ["Memoria de buffers", `${fmt(a.buffersMB)} MB`]]} />
        {rec && typeof rec === "object" && <Section title="Última grabación de la salida" rows={[["Duración", `${rec.seconds} s`], ["Pico de muestra", `${rec.peak} (${rec.peakDbfs} dBFS)`], ["Pico real", `${rec.truePeakDbtp} dBTP`], ["Muestras recortadas", fmt(rec.clipped)], ["Reducción máxima del limitador", rec.limiterMinGain !== null ? db(rec.limiterMinGain) : "—"], ["Eventos sonoros (música a 0)", fmt(rec.segments.count)], ["Latencia del limitador", `${fmt(rec.latency?.algorithmicMs)} ms`], ["Latencia del dispositivo (base + salida)", rec.latency ? `${rec.latency.deviceBaseMs} + ${rec.latency.deviceOutputMs} ms` : "—"]]} />}
        {form && (
          <section className="flex flex-col gap-3" data-testid="bump-diag-form">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-white/70">Observaciones (las escribes tú)</h3>
            {QUESTIONS.map((q) => <div key={q.key} className="flex flex-col gap-1"><span className="text-xs text-white/80">{q.label}</span><SegmentedControl ariaLabel={q.label} options={q.options} value={obs[q.key] ?? ""} onChange={(v) => setAnswer(q.key, v)} /></div>)}
            <TextareaField label="Problemas observados" rows={3} value={obs.problems ?? ""} onChange={(e) => setAnswer("problems", e.target.value.slice(0, 2000))} />
          </section>
        )}
      </div>
      <footer className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" className="min-h-10" onClick={() => setForm((v) => !v)} aria-expanded={form}><NotebookPen size={16} aria-hidden /> Observaciones</Button>
        <Button type="button" variant="secondary" className="min-h-10" onClick={recordOutput} disabled={rec === "on" || rec === "analysing"} data-testid="bump-diag-record"><Mic size={16} aria-hidden /> {rec === "on" ? "Grabando…" : rec === "analysing" ? "Analizando…" : `Grabar ${REC_SECONDS} s`}</Button>
        <Button type="button" className="min-h-10" onClick={exportJson} data-testid="bump-diag-export"><Download size={16} aria-hidden /> Descargar JSON</Button>
        <Button type="button" variant="secondary" className="min-h-10" onClick={copyJson}><ClipboardCopy size={16} aria-hidden /> Copiar</Button>
      </footer>
      {note && <p className="text-xs text-white/80" role="status">{note}</p>}
    </aside>
  );
}
