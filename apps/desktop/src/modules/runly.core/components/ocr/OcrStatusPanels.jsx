import { Alert, AlertDescription, AlertTitle, Button, ProgressMeter, SectionCard, StatStrip, StatusPill, SwitchField } from '@runly/ui';
import { Activity, AlertTriangle, Cpu, Pause, Play, ScanText } from 'lucide-react';
import { BACKFILL_STATES, FORMAT_LABELS, OPERATIONAL, PROFILES, STATES, mib } from './ocrConstants';

const fmtDate = (value) => new Date(value).toLocaleString('es-MX');
const kib = (bytes) => `${Math.round(bytes / 1024).toLocaleString('es-MX')} KiB`;

export function workerInfo(status) {
  const connected = status.workers.find((worker) => worker.connected);
  const physical = connected?.capabilities;
  const compatible = physical?.protocol >= 2;
  const label = physical ? (compatible ? 'Worker conectado' : 'Actualizar worker') : status.workers.length ? 'Worker desconectado'
    : status.installation?.configured ? 'Servicio instalado, sin conexión' : 'Servicio no instalado';
  return { connected, physical, compatible, label };
}

// Master switch, pause and live state. Both controls save on their own: they are live actions, not draft edits.
export function OcrStatusHeader({ status, config, scope, pending, onToggle, onPause }) {
  const { compatible, label } = workerInfo(status);
  const [operationalLabel, tone] = OPERATIONAL[status.operational] ?? OPERATIONAL.disabled;
  const on = config.profile !== 'OFF';
  const paused = on && Boolean(config.paused);
  const profile = PROFILES.find((item) => item.value === config.profile)?.label ?? config.profile;
  return (
    <SectionCard icon={ScanText} title="Reconocimiento de texto (OCR)"
      description="Extrae el texto de imágenes, PDF escaneados y documentos para que puedan encontrarse desde la búsqueda de Archivos.">
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border bg-[hsl(var(--muted))]/30 px-4 py-3">
          <SwitchField id={`content-ocr-${scope}`} label={scope === 'instance' ? 'Permitir OCR en la instancia' : 'Activar OCR en esta empresa'}
            checked={on} disabled={pending} onChange={onToggle}
            description={!on ? 'Desactivado. Al activarlo se aplica el perfil Inteligente, que puedes ajustar después.'
              : paused ? `En pausa con el perfil ${profile}. La cola se conserva.` : `Activo con el perfil ${profile}.`} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2" role="status">
            <StatusPill tone={tone} icon={Activity}>{operationalLabel}</StatusPill>
            <StatusPill tone={compatible ? 'success' : 'warning'} icon={Cpu}>{label}</StatusPill>
            <StatusPill tone="neutral">Motor {status.engine}</StatusPill>
          </div>
          {on && (
            <Button type="button" size="sm" variant={paused ? 'default' : 'outline'} disabled={pending} onClick={() => onPause(!paused)}>
              {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
              {paused ? 'Reanudar procesamiento' : 'Pausar procesamiento'}
            </Button>
          )}
        </div>
        {!compatible && (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>{status.installation?.configured ? 'El servicio OCR no se ha conectado' : 'El servicio OCR no está instalado'}</AlertTitle>
            <AlertDescription>
              {status.installation?.configured
                ? 'El Installer ya lo configuró. Si no se conecta en unos minutos, revisa los registros del servicio Content OCR.'
                : 'Instálalo con la opción Content Intelligence del Installer y vuelve a esta pantalla. Puedes dejar la política lista mientras tanto.'}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </SectionCard>
  );
}

export function OcrWorkerPanel({ status, scope }) {
  const { connected, physical } = workerInfo(status);
  const jobMemory = physical?.memoryLimit ? Math.min(status.effective.memoryMiB, Math.floor(physical.memoryLimit * 0.85 / 1048576)) : null;
  const governor = physical?.governor === 'ready' ? 'Disponible' : physical?.governor === 'paused' ? 'En pausa por recursos' : 'Recursos sin verificar';
  const rows = [
    scope === 'instance' && ['Límite físico', `${physical?.cpuLimit ?? 'Sin telemetría'} CPU · ${physical?.memoryLimit ? `${mib(physical.memoryLimit)} RAM` : 'RAM desconocida'}`],
    scope === 'instance' && jobMemory != null && ['Memoria por trabajo', `${jobMemory} MiB${jobMemory < 384 ? ' (no permite alta precisión)' : ''}`],
    scope === 'instance' && physical && ['Uso observado', `${mib(physical.memoryUsed ?? 0)} · CPU ${physical.cpuUsedPercent == null ? 'sin muestra' : `${Math.round(physical.cpuUsedPercent)}%`} · ${governor}`],
    scope === 'instance' && physical?.tempFreeBytes != null && ['Temporal libre', mib(physical.tempFreeBytes)],
    ['Idiomas instalados', physical?.languages?.join(', ') || 'Sin información'],
    ['Modelos', Object.keys(physical?.models ?? {}).join(', ') || 'Sin información'],
    ['Formatos de imagen', physical?.media ? physical.media.formats.map((f) => FORMAT_LABELS[f] ?? f).join(', ') : 'Sin información (actualiza el worker)'],
    ['Fotografías HEIC (iPhone)', !physical?.media ? 'Sin información' : physical.media.heif ? `Disponible${physical.media.libheif ? ` · libheif ${physical.media.libheif}` : ''}`
      : physical.media.heifInstalled ? 'Desactivado por configuración (RUNLY_CONTENT_HEIC=off)' : 'No incluido en este worker'],
    ['Último heartbeat', connected?.heartbeatAt ? fmtDate(connected.heartbeatAt) : 'Sin conexión'],
  ].filter(Boolean);
  return (
    <SectionCard icon={Cpu} title="Worker OCR"
      description={scope === 'instance' ? 'Los límites físicos vienen del contenedor; cámbialos desde infraestructura. Empieza con un trabajo simultáneo.' : 'Servicio compartido de la instancia que procesa los archivos.'}>
      <dl className="grid gap-x-8 gap-y-0 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 border-b border-[hsl(var(--border))]/60 py-2 text-sm">
            <dt className="shrink-0 text-[hsl(var(--muted-foreground))]">{label}</dt>
            <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

export function OcrActivityPanel({ status, scope }) {
  const history = status.history;
  const pct = history?.progress != null ? Math.round(history.progress * 100) : null;
  const eta = history && (history.etaSeconds == null ? history.etaNote
    : `${history.etaNote}: ${history.etaSeconds < 3600 ? `${Math.ceil(history.etaSeconds / 60)} min` : `${(history.etaSeconds / 3600).toFixed(1)} h`}`);
  const derived = status.counts.reduce((n, item) => n + (item.derivedBytes ?? 0), 0);
  const details = [
    ['Concurrencia efectiva', `${status.effective.concurrency} · hasta ${status.effective.maxPages} páginas · perfil ${PROFILES.find((p) => p.value === status.effective.profile)?.label ?? status.effective.profile}`],
    ['Texto y metadatos derivados', `${kib(derived)} (sin contar índices)`],
    scope === 'instance' && Number.isFinite(status.indexBytes) && ['Índices de la instancia', kib(status.indexBytes)],
    ['Terminados en 15 min', String(status.rate?.completed ?? 0)],
    ['Última actividad', status.rate?.lastActivity ? fmtDate(status.rate.lastActivity) : 'Sin actividad reciente'],
    status.pressure && ['Presión de la API', status.pressure.paused ? 'Procesamiento en pausa' : 'Sin pausa'],
  ].filter(Boolean);
  const incidents = status.recent?.filter((item) => item.errorCode).slice(0, 5) ?? [];
  return (
    <SectionCard icon={Activity} title="Actividad" description="Se actualiza cada 15 segundos. El procesamiento continúa aunque cierres esta pantalla.">
      <div className="flex flex-col gap-5">
        {status.counts.length > 0
          ? <StatStrip items={status.counts.map((item) => ({ key: item.state, label: STATES[item.state] ?? item.state, value: item.count.toLocaleString('es-MX') }))} />
          : <p className="text-sm text-[hsl(var(--muted-foreground))]">Aún no se ha procesado ningún archivo.</p>}
        {history && (
          <div role="group" aria-label="Progreso del histórico" className="flex flex-col gap-2 rounded-lg border p-4">
            {pct != null && <ProgressMeter value={pct} max={100} tone="brand" label="Indexación histórica" valueLabel={`${pct}%`} />}
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {history.discovered} recorridos de {history.eligible == null ? '?' : `${history.eligibleCapped ? 'más de ' : ''}${history.eligible}`} elegibles · {history.enqueued} encolados · {history.omitted} omitidos. {eta}.
            </p>
            {history.recovery && (
              <p className="text-xs text-[hsl(var(--muted-foreground))]" aria-label="Resultado de la recuperación">
                Recuperación: {history.recovery.recovered} con texto · {history.recovery.empty} sin texto · {history.recovery.pending} pendientes ·{' '}
                {history.recovery.failed} fallidos · {history.recovery.stillUnsupported} todavía incompatibles.
              </p>
            )}
          </div>
        )}
        <dl className="grid">
          {details.map(([label, value]) => (
            <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 border-b border-[hsl(var(--border))]/60 py-2 text-sm">
              <dt className="shrink-0 text-[hsl(var(--muted-foreground))]">{label}</dt>
              <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {(status.backfill.length > 0 || incidents.length > 0) && (
          <ul className="flex flex-col gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
            {status.backfill.map((item) => (
              <li key={`${item.companyId}:${item.kind}`}>{item.kind === 'new' ? 'Archivos nuevos' : 'Histórico'}: {BACKFILL_STATES[item.state] ?? item.state} · {item.discovered} recorridos · {item.enqueued} encolados · {item.omitted} omitidos</li>
            ))}
            {incidents.map((item, index) => (
              <li key={index} className="text-amber-700 dark:text-amber-300">Incidencia {item.errorCode} · {STATES[item.state] ?? item.state}</li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
