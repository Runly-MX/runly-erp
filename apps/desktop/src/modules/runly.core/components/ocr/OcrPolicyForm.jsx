import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Button, ChoiceCardGroup, ComboboxField, ConfirmDialog, DateField, FieldWrapper,
  NumberField, SectionCard, SelectField, StatusPill, SwitchField, TagsField, TextField } from '@runly/ui';
import { FolderClock, Gauge, Hash, ImageUp, ListChecks, Pause, Play, RotateCcw, SlidersHorizontal, Square, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { runly } from '../../../../lib/runly';
import { useActiveCompany } from '../../../../company/ActiveCompanyProvider';
import { BACKFILL_MODES, BACKFILL_STATES, LANGUAGE_NAMES, LANGUAGE_RE, LIMIT_GROUPS, MEDIA_FORMATS, MIME_RE, PREVIOUS_STATES, PROFILES, QUALITIES, QUALITY_HINTS, TOGGLE_GROUPS } from './ocrConstants';
import { OcrActivityPanel, OcrStatusHeader, OcrWorkerPanel, workerInfo } from './OcrStatusPanels';
import { OcrScheduleEditor } from './OcrScheduleEditor';

const LIMIT_FIELDS = LIMIT_GROUPS.flatMap((group) => group.fields);
const limitsView = (config) => Object.fromEntries(LIMIT_FIELDS.map(([key, , , , , toView]) => [key, String(toView ? toView(config[key]) : config[key])]));
const limitsValue = (views, config) => Object.fromEntries(LIMIT_FIELDS.map(([key, , min, max, , , fromView]) => {
  const n = Number(views[key]);
  if (views[key] === '' || !Number.isFinite(n)) return [key, config[key]];
  const clamped = Math.min(max, Math.max(min, n));
  return [key, fromView ? fromView(clamped) : Math.round(clamped)];
}));

// The master switch already turns OCR off; the profile picker only chooses how it runs.
const ACTIVE_PROFILES = PROFILES.filter((p) => p.value !== 'OFF');
const SCAN_TONES = { running: 'success', paused: 'warning', cancelled: 'neutral', done: 'neutral' };

// [title, description, confirm label, tone]
const CONFIRM = {
  recover: ['¿Recuperar los archivos ahora compatibles?', 'Solo vuelven a la cola los archivos que antes no se pudieron leer o nunca se procesaron. Los resultados válidos existentes, los originales, sus relaciones y permisos no cambian; un resultado anterior se conserva hasta que el nuevo termine.', 'Iniciar recuperación', 'primary'],
  start: ['¿Procesar los archivos históricos?', 'Se recorren los archivos de la empresa activa que coincidan con los filtros. El procesamiento respeta la política guardada.', 'Iniciar', 'primary'],
  cancel: ['¿Cancelar el recorrido histórico?', 'Los archivos ya procesados conservan su texto. Puedes iniciarlo de nuevo después.', 'Cancelar recorrido', 'warning'],
  retry: ['¿Reintentar los archivos fallidos?', 'Vuelven a la cola con la calidad elegida para el recorrido.', 'Reintentar', 'primary'],
  purge: ['¿Eliminar los resultados derivados?', 'Se eliminarán los textos e índices de esta empresa. Los archivos originales se conservan.', 'Purgar derivados', 'destructive'],
};

export function OcrPolicyForm({ status, scope, token }) {
  const { activeCompanyId } = useActiveCompany();
  const client = useQueryClient();
  const initial = status.config;
  const [config, setConfig] = useState(initial);
  const [languages, setLanguages] = useState(initial.languages);
  const [types, setTypes] = useState(initial.allowedMimeTypes);
  const [schedule, setSchedule] = useState(initial.schedule);
  const [limits, setLimits] = useState(() => limitsView(initial));
  const [filters, setFilters] = useState({ mode: 'all', mime: '', folderId: '', fromDate: '', toDate: '', quality: initial.quality, engineVersion: '', pipelineVersion: '',
    format: '', previousState: '', mediaVersion: '' });
  const [confirm, setConfirm] = useState(null);
  const folders = useQuery({ queryKey: ['content-folders', activeCompanyId], queryFn: () => runly.files.folders.tree(token), enabled: scope === 'company' });

  // `paused` always follows the saved policy: it is toggled live from the header, never through the draft.
  const draft = () => ({ ...config, ...limitsValue(limits, config), schedule, languages, allowedMimeTypes: types, paused: initial.paused });
  const dirty = JSON.stringify(draft()) !== JSON.stringify({ ...initial, ...limitsValue(limitsView(initial), initial) });
  const recoveryOnly = ['format', 'previousState', 'mediaVersion'];
  const filterPayload = Object.fromEntries(Object.entries(filters).filter(([k, v]) => v !== '' && (filters.mode === 'recoverable' || !recoveryOnly.includes(k))).map(([k, v]) => [k,
    k === 'fromDate' ? `${v}T00:00:00.000Z` : k === 'toDate' ? `${v}T23:59:59.999Z` : v]));

  // An object is a full policy (the master switch and pause save at once); a string is an operation.
  const action = useMutation({
    mutationFn: (op) => typeof op === 'object' ? runly.contentIntelligence.configure(scope, op, token)
      : op === 'purge' ? runly.contentIntelligence.purge(token)
        : op === 'retry' ? runly.contentIntelligence.retry({ quality: filters.quality }, token)
          : op === 'recover' ? runly.contentIntelligence.backfill({ action: 'start', filters: { ...filterPayload, mode: 'recoverable' } }, token)
            : runly.contentIntelligence.backfill({ action: op, filters: filterPayload }, token),
    onSuccess: () => { client.invalidateQueries({ queryKey: ['content-admin'] }); setConfirm(null); toast.success('Cambio aplicado'); },
    onError: (error) => toast.error(error.message),
  });
  const save = () => {
    if (!languages.length) return toast.error('Agrega al menos un idioma.');
    action.mutate(draft());
  };
  const discard = () => { setConfig(initial); setLanguages(initial.languages); setTypes(initial.allowedMimeTypes); setSchedule(initial.schedule); setLimits(limitsView(initial)); };

  const on = initial.profile !== 'OFF'; // sections follow the saved policy, not an unsaved profile pick
  const update = (key, value) => setConfig((prev) => ({ ...prev, [key]: value }));
  const installed = workerInfo(status).physical?.languages;
  const profileHint = PROFILES.find((p) => p.value === config.profile)?.hint;
  const busy = action.isPending;
  const scan = status.backfill.find((item) => item.kind === 'historical')?.state;
  const scanActive = scan === 'running' || scan === 'paused';
  const failed = status.counts.find((item) => item.state === 'failed')?.count ?? 0;
  const setFilter = (key) => (value) => setFilters((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="flex flex-col gap-6" aria-label={`Procesamiento de ${scope === 'instance' ? 'instancia' : 'empresa'}`}>
      <OcrStatusHeader status={status} config={initial} scope={scope} pending={busy}
        onToggle={(value) => action.mutate({ ...draft(), profile: value ? 'SMART' : 'OFF', paused: false })}
        onPause={(value) => action.mutate({ ...initial, paused: value })} />

      {on && <>
        <SectionCard icon={SlidersHorizontal} title="Perfil y calidad"
          description={scope === 'instance' ? 'Límites de la instancia. Cada empresa activa su propia política dentro de ellos.' : 'Política de esta empresa. Los límites efectivos nunca superan los de la instancia.'}>
          <div className="flex flex-col gap-5">
            <SelectField label="Perfil" value={config.profile} options={ACTIVE_PROFILES} onChange={(v) => update('profile', v)} hint={profileHint} />
            <FieldWrapper label="Calidad OCR" hint={QUALITY_HINTS[config.quality]}>
              <ChoiceCardGroup ariaLabel="Calidad OCR" columns={3} size="sm" options={QUALITIES} value={config.quality} onChange={(v) => update('quality', v)} />
            </FieldWrapper>
            <TagsField label="Idiomas del documento" value={languages} onChange={setLanguages} placeholder="spa, eng... y Enter"
              normalizeItem={(v) => v.trim().toLowerCase()}
              validateItem={(v) => (!LANGUAGE_RE.test(v) ? 'Usa el código de idioma, por ejemplo spa o eng.' : languages.length >= 4 ? 'Máximo 4 idiomas.' : null)}
              hint={`Códigos del motor OCR (${languages.map((l) => LANGUAGE_NAMES[l] ? `${l} = ${LANGUAGE_NAMES[l]}` : l).join(', ') || 'spa = español, eng = inglés'}). Instalados en el worker: ${installed?.join(', ') || 'sin información'}.`} />
          </div>
        </SectionCard>

        <SectionCard icon={ListChecks} title="Comportamiento" description="Qué archivos se procesan, cuándo y cómo se usan los resultados.">
          <div className="flex flex-col gap-5">
            {TOGGLE_GROUPS.map((group) => (
              <fieldset key={group.title} className="flex flex-col gap-2">
                <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{group.title}</legend>
                <div className="divide-y divide-[hsl(var(--border))] rounded-lg border">
                  {group.items.map(([key, label, description]) => (
                    <SwitchField key={key} id={`ocr-${scope}-${key}`} className="px-4 py-3" label={label} description={description}
                      checked={Boolean(config[key])} onChange={(v) => update(key, v)} />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </SectionCard>

        <OcrScheduleEditor schedule={schedule} onChange={setSchedule} />

        <SectionCard icon={Gauge} title="Presupuestos y límites"
          description={`${status.effective.memoryMiB} MiB por trabajo · ${status.effective.threads} hilos · ${status.effective.cpuBudgetPercent}% de CPU`}>
          <Accordion type="single" collapsible>
            <AccordionItem value="limits" className="border-0">
              <AccordionTrigger className="rounded-md border px-4 py-2.5 text-sm font-medium hover:no-underline">Ajustar límites</AccordionTrigger>
              <AccordionContent className="px-0 pb-0 pt-5">
                <div className="flex flex-col gap-6">
                  {LIMIT_GROUPS.map((group) => (
                    <fieldset key={group.title} className="flex flex-col gap-3">
                      <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{group.title}</legend>
                      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {group.fields.map(([key, label, min, max, suffix]) => (
                          <NumberField key={key} icon={Hash} label={label} value={limits[key]} min={min} max={max} suffix={suffix}
                            allowNegative={false} allowDecimal={min < 1}
                            hint={`Entre ${min.toLocaleString('es-MX')} y ${max.toLocaleString('es-MX')}${suffix ? ` ${suffix}` : ''}`}
                            onChange={(e) => setLimits((prev) => ({ ...prev, [key]: e.target.value }))} />
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  <TagsField label="Tipos de archivo permitidos" value={types} onChange={setTypes} placeholder="application/pdf y Enter"
                    normalizeItem={(v) => v.trim().toLowerCase()} validateItem={(v) => (MIME_RE.test(v) ? null : 'Usa un tipo MIME, por ejemplo image/png.')}
                    hint="Vacío: todos los tipos compatibles. Los topes físicos del contenedor siempre prevalecen." />
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </SectionCard>

        {scope === 'company' && (
          <SectionCard icon={FolderClock} title="Archivos históricos"
            description="Procesa los archivos que se subieron antes de activar el OCR."
            action={scan ? <StatusPill tone={SCAN_TONES[scan] ?? 'neutral'}>Recorrido {BACKFILL_STATES[scan] ?? scan}</StatusPill> : null}>
            {!initial.historical ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-[hsl(var(--muted-foreground))]">
                Activa «Autorizar indexación histórica» en Comportamiento y guarda la política para usar esta sección.
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                {!scanActive && status.recoverable?.count > 0 && (
                  <div className="flex flex-col gap-3 rounded-lg border bg-[hsl(var(--muted))]/30 p-4 sm:flex-row sm:items-center sm:justify-between" role="status">
                    <p className="text-sm">
                      <span className="font-medium">{status.recoverable.capped ? 'Más de ' : ''}{status.recoverable.count.toLocaleString('es-MX')} archivos</span> que antes no se pudieron leer
                      (por ejemplo, fotografías HEIC de iPhone) o que nunca se procesaron ya son compatibles con el procesador instalado.
                    </p>
                    <Button type="button" size="sm" className="shrink-0" disabled={busy} onClick={() => setConfirm('recover')}>
                      <ImageUp className="h-4 w-4" aria-hidden="true" />Recuperar archivos
                    </Button>
                  </div>
                )}
                {/* Filters only apply when a run starts, so they hide while one is in progress. */}
                {!scanActive && (
                  <div className="grid items-start gap-4 sm:grid-cols-2">
                    <SelectField label="Archivos a procesar" options={BACKFILL_MODES} value={filters.mode} onChange={setFilter('mode')} />
                    <SelectField label="Calidad para el recorrido" options={QUALITIES} value={filters.quality} onChange={setFilter('quality')} />
                    <ComboboxField label="Carpeta" placeholder="Todas las carpetas" value={filters.folderId}
                      options={(folders.data?.data?.folders ?? []).map((f) => ({ value: f.id, label: f.name }))}
                      onChange={(v) => setFilter('folderId')(v ?? '')} />
                    <TextField label="Tipo de archivo" placeholder="image/ o application/pdf" hint="Opcional." value={filters.mime}
                      onChange={(e) => setFilter('mime')(e.target.value)} />
                    <TextField label="Versión del motor de origen" placeholder="Todas las versiones" hint="Opcional. Filtra los resultados que quieres actualizar."
                      value={filters.engineVersion} onChange={(e) => setFilter('engineVersion')(e.target.value)} />
                    <TextField label="Versión del pipeline de origen" placeholder="Todos los pipelines" hint="Opcional. Los originales y el resultado anterior se conservan durante el proceso."
                      value={filters.pipelineVersion} onChange={(e) => setFilter('pipelineVersion')(e.target.value)} />
                    {filters.mode === 'recoverable' && <>
                      <SelectField label="Formato" placeholder="Todos los formatos" options={MEDIA_FORMATS} value={filters.format} onChange={(v) => setFilter('format')(v ?? '')}
                        hint="Formato detectado por el contenido o, si nunca se procesó, por el nombre." />
                      <SelectField label="Estado anterior" placeholder="Incompatibles, fallidos y sin procesar" options={PREVIOUS_STATES} value={filters.previousState}
                        onChange={(v) => setFilter('previousState')(v ?? '')} />
                      <TextField label="Versión de normalización de origen" placeholder="Todas las versiones" hint="Opcional. Por ejemplo legacy o runly-media-1."
                        value={filters.mediaVersion} onChange={(e) => setFilter('mediaVersion')(e.target.value)} />
                    </>}
                    <DateField label="Subidos desde" value={filters.fromDate} onChange={(e) => setFilter('fromDate')(e.target.value)} />
                    <DateField label="Subidos hasta" value={filters.toDate} onChange={(e) => setFilter('toDate')(e.target.value)} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                  {!scanActive && (
                    <Button type="button" size="sm" disabled={busy} onClick={() => setConfirm('start')}><Play className="h-4 w-4" aria-hidden="true" />Iniciar recorrido</Button>
                  )}
                  {scan === 'running' && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => action.mutate('pause')}><Pause className="h-4 w-4" aria-hidden="true" />Pausar recorrido</Button>
                  )}
                  {scan === 'paused' && (
                    <Button type="button" size="sm" disabled={busy} onClick={() => action.mutate('resume')}><Play className="h-4 w-4" aria-hidden="true" />Reanudar recorrido</Button>
                  )}
                  {failed > 0 && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm('retry')}>
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />Reintentar {failed.toLocaleString('es-MX')} fallidos
                    </Button>
                  )}
                  {scanActive && (
                    <Button type="button" size="sm" variant="ghost" className="sm:ml-auto" disabled={busy} onClick={() => setConfirm('cancel')}>
                      <Square className="h-4 w-4" aria-hidden="true" />Cancelar recorrido
                    </Button>
                  )}
                </div>
              </div>
            )}
          </SectionCard>
        )}
      </>}

      <OcrWorkerPanel status={status} scope={scope} />
      <OcrActivityPanel status={status} scope={scope} />

      {scope === 'company' && (
        <SectionCard icon={Trash2} title="Zona de peligro" className="border-[hsl(var(--destructive))]/30">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-[hsl(var(--muted-foreground))]">
              Borra el texto reconocido y los índices de búsqueda de esta empresa. Los archivos originales no se tocan.
            </p>
            <Button type="button" size="sm" variant="destructive" className="shrink-0" disabled={busy} onClick={() => setConfirm('purge')}>Purgar derivados</Button>
          </div>
        </SectionCard>
      )}

      {dirty && (
        <div className="sticky bottom-[calc(var(--sab,0px)+1rem)] z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-[hsl(var(--card))] px-4 py-3 shadow-lg">
          <p className="text-sm font-medium">Tienes cambios sin guardar</p>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>Descartar</Button>
            <Button type="submit" disabled={busy} onClick={save}>{busy ? 'Guardando...' : 'Guardar política'}</Button>
          </div>
        </div>
      )}

      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}
        title={CONFIRM[confirm]?.[0] ?? ''} description={CONFIRM[confirm]?.[1] ?? ''}
        confirmLabel={CONFIRM[confirm]?.[2] ?? 'Confirmar'} tone={CONFIRM[confirm]?.[3] ?? 'primary'} loading={busy}
        onConfirm={() => action.mutate(confirm)} />
    </div>
  );
}
