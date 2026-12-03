import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Button, ComboboxField, ConfirmDialog, DateField, NumberField,
  SectionCard, SegmentedControl, SelectField, SwitchField, TagsField, TextField } from '@runly/ui';
import { FolderClock, Gauge, Hash, ListChecks, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { runly } from '../../../../lib/runly';
import { useActiveCompany } from '../../../../company/ActiveCompanyProvider';
import { BACKFILL_MODES, LANGUAGE_NAMES, LANGUAGE_RE, LIMIT_GROUPS, MIME_RE, PROFILES, QUALITIES, QUALITY_HINTS, TOGGLE_GROUPS } from './ocrConstants';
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

const CONFIRM = {
  start: ['¿Procesar los archivos históricos?', 'Se recorren los archivos de la empresa activa que coincidan con los filtros. El procesamiento respeta la política guardada.'],
  cancel: ['¿Cancelar el recorrido histórico?', 'Los archivos ya procesados conservan su texto. Puedes iniciarlo de nuevo después.'],
  retry: ['¿Reintentar los archivos fallidos?', 'Vuelven a la cola con la calidad elegida en los filtros del histórico.'],
  purge: ['¿Eliminar los resultados derivados?', 'Se eliminarán los textos e índices de esta empresa. Los archivos originales se conservan.'],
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
  const [filters, setFilters] = useState({ mode: 'all', mime: '', folderId: '', fromDate: '', toDate: '', quality: initial.quality });
  const [confirm, setConfirm] = useState(null);
  const folders = useQuery({ queryKey: ['content-folders', activeCompanyId], queryFn: () => runly.files.folders.tree(token), enabled: scope === 'company' });

  const draft = () => ({ ...config, ...limitsValue(limits, config), schedule, languages, allowedMimeTypes: types });
  const dirty = JSON.stringify(draft()) !== JSON.stringify({ ...initial, ...limitsValue(limitsView(initial), initial) });
  const filterPayload = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '').map(([k, v]) => [k,
    k === 'fromDate' ? `${v}T00:00:00.000Z` : k === 'toDate' ? `${v}T23:59:59.999Z` : v]));

  // An object is a full policy (the master switch saves at once); a string is an operation.
  const action = useMutation({
    mutationFn: (op) => typeof op === 'object' ? runly.contentIntelligence.configure(scope, op, token)
      : op === 'purge' ? runly.contentIntelligence.purge(token)
        : op === 'retry' ? runly.contentIntelligence.retry({ quality: filters.quality }, token)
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

  return (
    <div className="flex flex-col gap-6" aria-label={`Procesamiento de ${scope === 'instance' ? 'instancia' : 'empresa'}`}>
      <OcrStatusHeader status={status} config={initial} scope={scope} pending={busy}
        onToggle={(value) => action.mutate({ ...draft(), profile: value ? 'SMART' : 'OFF', paused: false })} />

      {on && <>
        <SectionCard icon={SlidersHorizontal} title="Perfil y calidad"
          description={scope === 'instance' ? 'Límites de la instancia. Cada empresa activa su propia política dentro de ellos.' : 'Política de esta empresa. Los límites efectivos nunca superan los de la instancia.'}>
          <div className="flex flex-col gap-5">
            <div className="grid gap-5 md:grid-cols-2">
              <SelectField label="Perfil" value={config.profile} options={PROFILES} onChange={(v) => update('profile', v)} hint={profileHint} />
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-foreground/80">Calidad OCR</span>
                <SegmentedControl ariaLabel="Calidad OCR" variant="subtle" options={QUALITIES} value={config.quality} onChange={(v) => update('quality', v)} />
                <p className="text-xs text-[hsl(var(--muted-foreground))]">{QUALITY_HINTS[config.quality]}</p>
              </div>
            </div>
            <TagsField label="Idiomas del documento" value={languages} onChange={setLanguages} placeholder="spa, eng... y Enter"
              normalizeItem={(v) => v.trim().toLowerCase()}
              validateItem={(v) => (!LANGUAGE_RE.test(v) ? 'Usa el código de idioma, por ejemplo spa o eng.' : languages.length >= 4 ? 'Máximo 4 idiomas.' : null)}
              hint={`Códigos del motor OCR (${languages.map((l) => LANGUAGE_NAMES[l] ? `${l} = ${LANGUAGE_NAMES[l]}` : l).join(', ') || 'spa = español, eng = inglés'}). Instalados en el worker: ${installed?.join(', ') || 'sin información'}.`} />
          </div>
        </SectionCard>

        <SectionCard icon={ListChecks} title="Comportamiento" description="Qué archivos se procesan, cuándo y cómo se usan los resultados.">
          <div className="flex flex-col gap-6">
            {TOGGLE_GROUPS.map((group) => (
              <fieldset key={group.title} className="flex flex-col gap-1">
                <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{group.title}</legend>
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

        <SectionCard icon={Gauge} title="Presupuestos y límites" padded={false} className="overflow-hidden">
          <Accordion type="single" collapsible>
            <AccordionItem value="limits" className="border-0">
              <AccordionTrigger className="px-5">
                <span className="text-left text-sm text-[hsl(var(--muted-foreground))]">
                  {status.effective.memoryMiB} MiB por trabajo · {status.effective.threads} hilos · {status.effective.cpuBudgetPercent}% de CPU
                </span>
              </AccordionTrigger>
              <AccordionContent className="px-5 pb-5">
                <div className="flex flex-col gap-6">
                  {LIMIT_GROUPS.map((group) => (
                    <fieldset key={group.title} className="flex flex-col gap-3">
                      <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{group.title}</legend>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
            description={config.historical ? 'Procesa los archivos que se subieron antes de activar el OCR.' : 'Activa "Autorizar indexación histórica" en Comportamiento para usar esta sección.'}>
            <div className="flex flex-col gap-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Archivos a procesar" options={BACKFILL_MODES} value={filters.mode} onChange={(v) => setFilters((p) => ({ ...p, mode: v }))} />
                <SelectField label="Calidad para el recorrido" options={QUALITIES} value={filters.quality} onChange={(v) => setFilters((p) => ({ ...p, quality: v }))} />
                <ComboboxField label="Carpeta" placeholder="Todas las carpetas" value={filters.folderId}
                  options={(folders.data?.data?.folders ?? []).map((f) => ({ value: f.id, label: f.name }))}
                  onChange={(v) => setFilters((p) => ({ ...p, folderId: v ?? '' }))} />
                <TextField label="Tipo de archivo (opcional)" placeholder="image/ o application/pdf" value={filters.mime}
                  onChange={(e) => setFilters((p) => ({ ...p, mime: e.target.value }))} />
                <DateField label="Subidos desde" value={filters.fromDate} onChange={(e) => setFilters((p) => ({ ...p, fromDate: e.target.value }))} />
                <DateField label="Subidos hasta" value={filters.toDate} onChange={(e) => setFilters((p) => ({ ...p, toDate: e.target.value }))} />
              </div>
              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button type="button" size="sm" disabled={busy || !initial.historical} onClick={() => setConfirm('start')}>Iniciar histórico</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => action.mutate('pause')}>Pausar</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => action.mutate('resume')}>Reanudar</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm('retry')}>Reintentar fallidos</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm('cancel')}>Cancelar histórico</Button>
              </div>
            </div>
          </SectionCard>
        )}
      </>}

      <OcrWorkerPanel status={status} scope={scope} />
      <OcrActivityPanel status={status} scope={scope} />

      {scope === 'company' && (
        <SectionCard icon={Trash2} title="Eliminar resultados" description="Borra el texto reconocido y los índices de búsqueda de esta empresa. Los archivos originales no se tocan."
          action={<Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => setConfirm('purge')}>Purgar derivados</Button>} />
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
        confirmLabel="Confirmar" onConfirm={() => action.mutate(confirm)} />
    </div>
  );
}
