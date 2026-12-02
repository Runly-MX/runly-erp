import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent, Badge, Button, Card, CheckboxField, ComboboxField, ConfirmDialog, DateField, ErrorState, SelectField, SwitchField, TextField } from '@runly/ui';
import { toast } from 'sonner';
import { runly } from '../../../lib/runly';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';

const PROFILES = [{ value: 'OFF', label: 'Desactivado' }, { value: 'LIGHT', label: 'Ligero' }, { value: 'SMART', label: 'Inteligente' },
  { value: 'DEDICATED', label: 'Dedicado' }, { value: 'CUSTOM', label: 'Personalizado' }];
const QUALITIES = [{ value: 'fast', label: 'Rápido' }, { value: 'balanced', label: 'Equilibrado' }, { value: 'accurate', label: 'Alta precisión' }];
const NUMBERS = [['concurrency', 'Trabajos simultáneos', 1, 4], ['maxPages', 'Páginas máximas', 1, 200],
  ['maxFileBytes', 'Tamaño máximo (bytes)', 1024, 67108864], ['maxPixels', 'Píxeles máximos', 100000, 40000000],
  ['timeoutSeconds', 'Tiempo máximo por trabajo (segundos)', 10, 900], ['retries', 'Intentos máximos', 1, 5], ['maxPending', 'Pendientes máximos', 1, 1000],
  ['memoryMiB','Presupuesto de memoria por trabajo (MiB)',128,4096],['threads','Hilos internos máximos',1,4],['cpuBudgetPercent','Uso medio del presupuesto de CPU (%)',10,100],
  ['dailyProcessingSeconds','Procesamiento diario por empresa (segundos)',60,86400],['retentionDays','Retención de resultados (días)',1,3650]];
const OPERATIONAL = { disabled: ['Desactivado', 'secondary'], 'not-installed': ['Worker no instalado', 'secondary'], disconnected: ['Worker desconectado', 'secondary'],
  'paused-manual': ['Pausado manualmente', 'secondary'], 'outside-schedule': ['Fuera del horario autorizado', 'secondary'],
  'worker-error': ['Error de recursos del worker', 'destructive'],
  'paused-resources': ['Pausado por recursos', 'secondary'], operational: ['Operativo', 'success'] };
const STATES = { pending:'Pendientes',processing:'Procesando',done:'Texto disponible',partial:'Parciales',empty:'Sin texto',failed:'Fallidos',unsupported:'Omitidos',cancelled:'Cancelados' };
const MODES = [{value:'all',label:'Todos los elegibles'},{value:'never',label:'Nunca procesados'},{value:'failed',label:'Fallidos'},
  {value:'lowQuality',label:'Confianza baja'},{value:'oldEngine',label:'Motor anterior'}];
const Section = ({ title, children }) => <section className="space-y-3 border-t pt-4"><h3 className="text-sm font-semibold">{title}</h3>{children}</section>;
const mib = bytes => `${Math.round(bytes / 1048576)} MiB`;

function PolicyForm({ status, scope, token }) {
  const { activeCompanyId } = useActiveCompany();
  const folders = useQuery({queryKey:['content-folders',activeCompanyId],queryFn:()=>runly.files.folders.tree(token),enabled:scope==='company'});
  const [config, setConfig] = useState(status.config);
  const [languages, setLanguages] = useState(status.config.languages.join(','));
  const [confirm, setConfirm] = useState(null);
  const [types, setTypes] = useState(()=>status.config.allowedMimeTypes.join(','));
  const [filters,setFilters] = useState({mode:'all',mime:'',folderId:'',fromDate:'',toDate:'',quality:status.config.quality});
  const [schedule,setSchedule] = useState(()=>status.config.schedule);
  const filterPayload = Object.fromEntries(Object.entries(filters).filter(([,value])=>value!=='').map(([key,value])=>[
    key,key==='fromDate'?`${value}T00:00:00.000Z`:key==='toDate'?`${value}T23:59:59.999Z`:value]));
  const client = useQueryClient();
  const update = (key, value) => setConfig(previous => ({ ...previous, [key]: value }));
  const save = policy => runly.contentIntelligence.configure(scope, { ...policy, schedule, languages: languages.split(',').map(value => value.trim()).filter(Boolean),allowedMimeTypes:types.split(',').map(value=>value.trim()).filter(Boolean) }, token);
  // An object is a policy to save as-is (the OCR switch saves immediately, before state settles).
  const action = useMutation({ mutationFn: operation => typeof operation === 'object' ? save(operation)
    : operation === 'save' ? save(config)
    : operation === 'purge' ? runly.contentIntelligence.purge(token)
      : operation === 'retry' ? runly.contentIntelligence.retry({ quality: filters.quality }, token)
      : runly.contentIntelligence.backfill({ action: operation,filters:filterPayload }, token),
  onSuccess: () => { client.invalidateQueries({ queryKey: ['content-admin'] }); setConfirm(null); toast.success('Cambio aplicado'); },
  onError: error => toast.error(error.message) });
  const connected = status.workers.find(worker=>worker.connected);
  const physical = connected?.capabilities;
  const compatible = physical?.protocol>=2;
  const [operationalLabel, operationalVariant] = OPERATIONAL[status.operational] ?? OPERATIONAL.disabled;
  const ocrOn = config.profile !== 'OFF';
  const toggleOcr = value => action.mutate({ ...config, profile: value ? 'SMART' : 'OFF', paused: false });
  const workerLabel = physical ? (compatible ? 'Worker conectado' : 'Actualizar worker') : status.workers.length ? 'Worker desconectado'
    : status.installation?.configured ? 'Servicio instalado, sin conexión' : 'Servicio no instalado';
  const jobMemory = physical?.memoryLimit ? Math.min(status.effective.memoryMiB, Math.floor(physical.memoryLimit * 0.85 / 1048576)) : null;
  const telemetry = [
    scope === 'instance' && ['Límite físico', `${physical?.cpuLimit ?? 'sin telemetría'} CPU · ${physical?.memoryLimit ? `${mib(physical.memoryLimit)} RAM` : 'RAM desconocida'}`],
    scope === 'instance' && jobMemory != null && ['Memoria por trabajo', `${jobMemory} MiB${jobMemory < 384 ? ' (no permite alta precisión)' : ''}`],
    scope === 'instance' && physical && ['Uso observado', `${mib(physical.memoryUsed ?? 0)} · CPU ${physical.cpuUsedPercent == null ? 'sin muestra' : `${Math.round(physical.cpuUsedPercent)}%`} · ${physical.governor === 'ready' ? 'Disponible' : physical.governor === 'paused' ? 'En pausa por recursos' : 'Recursos sin verificar'}`],
    scope === 'instance' && physical?.tempFreeBytes != null && ['Temporal libre', mib(physical.tempFreeBytes)],
    ['Idiomas instalados', physical?.languages?.join(', ') || 'Sin información'],
    ['Modelos', Object.keys(physical?.models ?? {}).join(', ') || 'Sin información'],
    connected?.heartbeatAt && ['Último heartbeat', new Date(connected.heartbeatAt).toLocaleString('es-MX')],
  ].filter(Boolean);
  return <div className="space-y-4">
    <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <SwitchField id={`content-ocr-${scope}`} label="Procesamiento OCR" checked={ocrOn} disabled={action.isPending} onChange={toggleOcr}
        description={ocrOn ? `Activo con el perfil ${PROFILES.find(item => item.value === config.profile)?.label ?? config.profile}. Extrae texto de PDF escaneados e imágenes para buscarlos.` : 'Desactivado. Actívalo para extraer texto de PDF escaneados e imágenes y poder buscarlos.'} />
      <div className="flex flex-wrap gap-2">
        <Badge variant={operationalVariant} role="status">{operationalLabel}</Badge>
        <Badge variant={compatible ? 'success' : 'secondary'}>{workerLabel}</Badge>
        <Badge variant="secondary">{status.engine}</Badge>
      </div>
      {!compatible && <p className="rounded-md border border-dashed bg-background p-3 text-xs text-muted-foreground">{status.installation?.configured ? 'Servicio instalado por el Installer, pendiente de conexión. Si no conecta, revisa los registros del servicio Content OCR.' : 'El servicio OCR aún no está instalado. Instálalo con la opción Content Intelligence del Installer y vuelve a esta pantalla.'}</p>}
    </div>
    {ocrOn && <>
    <Section title="Política">
      <p className="text-xs text-muted-foreground">{scope === 'instance' ? 'Límites de la instancia. Cada empresa debe activar su propia política.' : 'Política de esta empresa. Los límites efectivos se reducen a los autorizados por la instancia.'}</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Perfil" value={config.profile} options={PROFILES} onChange={value => update('profile', value)} />
        <SelectField label="Calidad OCR" value={config.quality} options={QUALITIES} onChange={value => update('quality', value)} />
        <TextField label="Idiomas (separados por coma)" value={languages} onChange={e => setLanguages(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">Ligero extrae documentos digitales. Inteligente, Dedicado y Personalizado permiten OCR automático. Los perfiles no instalan el worker ni amplían sus límites físicos.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[['paused', 'Pausar procesamiento'], ['searchEnabled', 'Buscar en resultados existentes'], ['automaticProcessing','Procesar archivos nuevos automáticamente'],['digitalExtraction','Extraer texto digital'],['autoOcr','OCR automático'],['manualOcr', 'Permitir OCR manual'],['imageOcr','OCR de imágenes'],['pdfOcr','OCR de PDF escaneados'], ['historical', 'Autorizar indexación histórica']].map(([key, label]) => <CheckboxField key={key} label={label} checked={config[key]} onChange={event => update(key, event.target.checked)} />)}
      </div>
    </Section>
    <Section title="Worker">
      <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">{telemetry.map(([label, value]) => <div key={label} className="flex min-w-0 justify-between gap-3 border-b border-border/50 pb-1.5"><dt className="text-muted-foreground">{label}</dt><dd className="truncate text-right font-medium" title={value}>{value}</dd></div>)}</dl>
      {scope === 'instance' && <p className="text-xs text-muted-foreground">Para cambiar los límites físicos, actualiza el contenedor desde infraestructura. Concurrencia uno es la recomendación inicial conservadora.</p>}
    </Section>
    <Accordion type="multiple">
      <AccordionItem value="limits"><AccordionTrigger>Presupuestos y límites</AccordionTrigger><AccordionContent><div className="grid gap-4 sm:grid-cols-2">
        {NUMBERS.map(([key,label,min,max])=><TextField key={key} type="number" label={label} value={config[key]} min={min} max={max} onChange={event=>update(key,Number(event.target.value))} />)}
        <TextField label="Tipos MIME permitidos (vacío: todos los compatibles)" value={types} onChange={event=>setTypes(event.target.value)} />
      </div><p className="mt-3 text-xs text-muted-foreground">Presupuesto autorizado por políticas: {status.effective.memoryMiB} MiB por trabajo, {status.effective.threads} hilos y {status.effective.cpuBudgetPercent}% de la CPU asignada. Los topes físicos del contenedor prevalecen. Alta precisión requiere al menos 384 MiB efectivos; no garantiza mejor exactitud para todos los documentos.</p></AccordionContent></AccordionItem>
      <AccordionItem value="schedule"><AccordionTrigger>Horario de procesamiento</AccordionTrigger><AccordionContent><div className="space-y-3">
        <TextField label="Zona horaria de procesamiento" value={schedule.timeZone} onChange={event=>setSchedule(previous=>({...previous,timeZone:event.target.value}))} />
        <p className="text-xs text-muted-foreground">Sin ventanas, se permite cualquier hora. Una ventana que cruza medianoche continúa al día siguiente.</p>
        {schedule.windows.map((window,index)=><div key={index} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-3">
          <div className="sm:col-span-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'].map((label,day)=><CheckboxField key={label} label={label} checked={window.days.includes(day)} onChange={event=>setSchedule(previous=>({...previous,windows:previous.windows.map((w,i)=>i===index?{...w,days:event.target.checked?[...w.days,day]:w.days.filter(d=>d!==day)}:w)}))} />)}</div>
          <TextField label="Desde (HH:MM)" value={window.start} onChange={event=>setSchedule(previous=>({...previous,windows:previous.windows.map((w,i)=>i===index?{...w,start:event.target.value}:w)}))} />
          <TextField label="Hasta (HH:MM)" value={window.end} onChange={event=>setSchedule(previous=>({...previous,windows:previous.windows.map((w,i)=>i===index?{...w,end:event.target.value}:w)}))} />
          <Button variant="outline" onClick={()=>setSchedule(previous=>({...previous,windows:previous.windows.filter((_,i)=>i!==index)}))}>Quitar ventana</Button>
        </div>)}
        <Button variant="outline" disabled={schedule.windows.length>=14} onClick={()=>setSchedule(previous=>({...previous,windows:[...previous.windows,{days:[0,1,2,3,4,5,6],start:'22:00',end:'06:00'}]}))}>Añadir ventana</Button>
      </div></AccordionContent></AccordionItem>
      {scope==='company' && <AccordionItem value="historical"><AccordionTrigger>Seleccionar archivos históricos</AccordionTrigger><AccordionContent><div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Archivos a procesar" options={MODES} value={filters.mode} onChange={value=>setFilters(previous=>({...previous,mode:value}))} />
        <SelectField label="Calidad para el recorrido" options={QUALITIES} value={filters.quality} onChange={value=>setFilters(previous=>({...previous,quality:value}))} />
        <ComboboxField label="Carpeta" placeholder="Todas las carpetas" options={(folders.data?.data?.folders??[]).map(folder=>({value:folder.id,label:folder.name}))} value={filters.folderId} onChange={value=>setFilters(previous=>({...previous,folderId:value??''}))} />
        <TextField label="Tipo MIME o prefijo (opcional)" value={filters.mime} onChange={event=>setFilters(previous=>({...previous,mime:event.target.value}))} />
        <DateField label="Creado desde (UTC)" value={filters.fromDate} onChange={event=>setFilters(previous=>({...previous,fromDate:event.target.value}))} />
        <DateField label="Creado hasta (UTC)" value={filters.toDate} onChange={event=>setFilters(previous=>({...previous,toDate:event.target.value}))} />
      </div></AccordionContent></AccordionItem>}
    </Accordion>
    </>}
    <Section title="Actividad">
      {status.counts.length > 0 && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{status.counts.map(item=><div key={item.state} className="rounded-md border bg-muted/30 px-3 py-2"><dt className="text-xs text-muted-foreground">{STATES[item.state]??item.state}</dt><dd className="text-lg font-semibold tabular-nums">{item.count}</dd></div>)}</dl>}
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>Concurrencia efectiva: {status.effective.concurrency} · Páginas: {status.effective.maxPages} · Perfil: {status.effective.profile}</p>
      <p>Texto y metadatos derivados: {Math.round(status.counts.reduce((n,item)=>n+(item.derivedBytes??0),0)/1024)} KiB. No incluye el tamaño físico de índices.</p>
      {scope==='instance' && Number.isFinite(status.indexBytes) && <p>Índices de contenido de la instancia: {Math.round(status.indexBytes/1024)} KiB.</p>}
      <p>Intentos finalizados (hasta los 1,000 más recientes de 15 minutos): {status.rate?.completed??0}. Última actividad: {status.rate?.lastActivity?new Date(status.rate.lastActivity).toLocaleString('es-MX'):'sin actividad reciente'}.</p>
      {status.history && <div role="group" aria-label="Progreso del histórico" className="space-y-1">
        <p>Histórico: {status.history.discovered} recorridos de {status.history.eligible==null?'?':`${status.history.eligibleCapped?'más de ':''}${status.history.eligible}`} elegibles · {status.history.enqueued} encolados · {status.history.omitted} omitidos</p>
        {status.history.progress!=null && <div className="h-2 w-full overflow-hidden rounded bg-muted" role="progressbar" aria-label="Avance de la indexación histórica" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(status.history.progress*100)}><div className="h-full bg-primary" style={{width:`${Math.round(status.history.progress*100)}%`}} /></div>}
        <p>{status.history.etaSeconds==null?status.history.etaNote:`${status.history.etaNote}: ${status.history.etaSeconds<3600?`${Math.ceil(status.history.etaSeconds/60)} min`:`${(status.history.etaSeconds/3600).toFixed(1)} h`}`}. El procesamiento continúa aunque cierres esta pantalla.</p>
      </div>}
      {status.backfill.map(item => <p key={`${item.companyId}:${item.kind}`}>{item.kind === 'new' ? 'Archivos nuevos' : 'Histórico'}: {item.state} · {item.discovered} recorridos · {item.enqueued} encolados · {item.omitted} omitidos</p>)}
      {status.recent?.filter(item=>item.errorCode).slice(0,5).map((item,index)=><p key={index}>Incidencia: {item.errorCode} · {STATES[item.state]??item.state}</p>)}
      {status.pressure && <p>Presión de la API: {status.pressure.paused?'procesamiento en pausa':'sin pausa'} · Host completo: sin telemetría.</p>}
    </div>
    </Section>
    <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
      {scope === 'company' ? <div className="flex flex-wrap gap-2">
        {ocrOn && <>
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => setConfirm('start')}>Iniciar histórico</Button>
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate('pause')}>Pausar</Button>
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate('resume')}>Reanudar</Button>
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => setConfirm('cancel')}>Cancelar histórico</Button>
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => setConfirm('retry')}>Reintentar fallidos</Button>
        </>}
        <Button type="button" size="sm" variant="destructive" disabled={action.isPending} onClick={() => setConfirm('purge')}>Purgar derivados</Button>
      </div> : <span />}
      {ocrOn && <Button type="submit" disabled={action.isPending} onClick={() => action.mutate('save')}>Guardar política</Button>}
    </div>
    <ConfirmDialog open={Boolean(confirm)} onOpenChange={open => !open && setConfirm(null)} title={confirm === 'purge' ? '¿Eliminar los resultados derivados?' : confirm === 'cancel' ? '¿Cancelar el recorrido histórico?' : '¿Procesar los archivos históricos?'}
      description={confirm === 'purge' ? 'Se eliminarán los textos e índices de esta empresa. Los originales se conservan.' : 'Esta acción se aplica a la empresa activa. El procesamiento respeta la política guardada.'}
      confirmLabel="Confirmar" onConfirm={() => action.mutate(confirm)} />
  </div>;
}

export function ContentIntelligenceSettings({ scope = 'instance', enabled = true }) {
  const { session, userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const token = session?.access_token;
  const status = useQuery({ queryKey: ['content-admin', scope, userProfile?.id, activeCompanyId], queryFn: () => runly.contentIntelligence.status(scope, token),
    enabled: Boolean(token) && enabled, refetchInterval: 15000 });
  if (!enabled) return null;
  return <Card className="min-w-0 p-4 space-y-4" aria-label={`Procesamiento de ${scope==='instance'?'instancia':'empresa'}`}><h2 className="text-base font-semibold">Procesamiento inteligente de archivos · {scope==='instance'?'Instancia':'Empresa'}</h2>
    {status.isError ? <ErrorState message={status.error.message} /> : status.data?.data
      ? <PolicyForm key={`${scope}:${activeCompanyId}:${status.data.data.config.profile}`} status={status.data.data} scope={scope} token={token} />
      : <p role="status" className="text-sm text-muted-foreground">Consultando el servicio…</p>}
  </Card>;
}
