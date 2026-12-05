import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, EmptyState, ErrorState, SearchInput } from '@runly/ui';
import { ChevronDown, ChevronUp, Loader2, ScanText } from "lucide-react";
import { toast } from 'sonner';
import { runly } from '../../../lib/runly';
import { useAuth } from '../../../auth/AuthProvider';
import { useFileContent } from '../hooks/useFileContent';
import { contentPageText } from '@runly/core/browser';
import { pageContainsQuery } from '../lib/content-overlay';
import { contentCause } from '../lib/content-causes';

const LABELS = { disabled: 'Procesamiento desactivado', unprocessed: 'Sin procesar', pending: 'Pendiente', processing: 'Procesando', done: 'Texto disponible',
  partial: 'Procesamiento parcial', empty: 'Sin texto detectable', failed: 'Error de procesamiento', unsupported: 'No compatible', cancelled: 'Cancelado' };

const PDF_ERRORS = { ENCRYPTED: 'El PDF está protegido con contraseña o cifrado: no se genera una copia.', NOT_NEEDED: 'Este PDF ya tiene texto seleccionable.',
  LIMIT: 'El PDF supera los límites de procesamiento.', RESOURCES: 'No hay recursos suficientes en el procesador.', TIMEOUT: 'La generación tardó demasiado.',
  DOWNLOAD: 'No se pudo leer el original.', UNSUPPORTED: 'No se pudo generar la copia de este PDF.', PARSER: 'No se pudo generar la copia de este PDF.', LEASE_EXPIRED: 'La generación se interrumpió. Inténtalo de nuevo.' };

export function FileContentPanel({ file,viewer=null }) {
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const client = useQueryClient();
  const [localSearch, setLocalSearch] = useState('');
  const search=viewer?.query??localSearch,setSearch=viewer?.setQuery??setLocalSearch;
  const result=useFileContent(file);
  const data = result.isError ? null : result.data?.data;
  const canProcess = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes('files.assets.update'));
  const canCancel = Boolean(userProfile?.isAdmin || file.uploadedById === userProfile?.id);
  const action = useMutation({ mutationFn: quality => quality === 'cancel'
    ? runly.contentIntelligence.cancel(file.id, token)
    : runly.contentIntelligence.process(file.id, { quality, reprocess: true }, token),
  onSuccess: () => client.invalidateQueries({ queryKey: ['file-content'] }), onError: error => toast.error(error.message) });
  const pdfCopy = data?.searchablePdf ?? null;
  const makePdf = useMutation({ mutationFn: () => runly.contentIntelligence.generateSearchablePdf(file.id, token),
    onSuccess: () => client.invalidateQueries({ queryKey: ['file-content'] }), onError: error => toast.error(error.message) });
  const downloadPdf = useMutation({ mutationFn: () => runly.contentIntelligence.searchablePdfLink(file.id, token),
    onSuccess: ({ data: link }) => { const anchor = document.createElement('a'); anchor.href = link.url; anchor.download = link.name; anchor.rel = 'noopener'; anchor.click(); },
    onError: error => toast.error(error.message) });
  const contentPages = (data?.pages ?? []).filter(page => contentPageText(page).trim());
  const text = contentPages.map(page => `${page.reference}\n${contentPageText(page)}`).join('\n\n');
  const copy=async()=>{
    try {await navigator.clipboard.writeText(text);toast.success('Texto copiado');}
    catch {toast.error('No se pudo copiar. Puedes seleccionar el texto.');}
  };
  const pages = contentPages.filter(page => pageContainsQuery(page, search));
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `${file.originalName}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const noText = !text && !result.isLoading && !result.isError && ['unprocessed', 'cancelled', 'failed', undefined].includes(data?.state);
  const busy = ['pending', 'processing'].includes(data?.state);
  const cause = contentCause(data);
  const tone = data?.state === 'done' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : data?.state === 'failed' ? 'bg-destructive/15 text-destructive'
    : busy ? 'bg-primary/15 text-primary' : 'bg-[hsl(var(--foreground)/0.07)] text-muted-foreground';
  return <section className={viewer ? 'space-y-3 p-4' : 'space-y-3 rounded-xl border p-3'} aria-label="Texto del archivo">
    <header className={`flex items-center gap-3 ${viewer ? 'pr-8' : ''}`}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary"><ScanText className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold leading-tight">Texto del archivo</h3>
        {!result.isError && <p role="status" className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}{result.isLoading ? 'Consultando…' : LABELS[data?.state] ?? 'Sin procesar'}{data?.state === 'processing' ? ` · ${data.progress}%` : ''}
        </p>}
      </div>
    </header>
    {result.isError && <ErrorState message={result.error.message} />}
    {data?.state === 'disabled' && <p className="text-xs text-muted-foreground">El reconocimiento de texto no está activado para esta empresa. Un administrador puede activarlo en Configuración.</p>}
    {noText && <p className="text-xs text-muted-foreground">{canProcess ? 'Este archivo aún no tiene texto reconocido. Pulsa Reconocer texto para extraerlo; al terminar podrás seleccionarlo sobre la imagen.' : 'Este archivo aún no tiene texto reconocido.'}</p>}
    {busy && <p className="text-xs text-muted-foreground">Reconociendo el texto. Puedes cerrar el visor; el proceso continúa.</p>}
    {!busy && cause && <div role="alert" className="space-y-1 rounded-md bg-[hsl(var(--foreground)/0.05)] p-2 text-xs">
      <p className="font-medium text-foreground">{cause.message}</p>
      {cause.retry && <p className="text-muted-foreground">{cause.retry}</p>}
    </div>}
    {data?.publishedAt && (busy || data.errorCode || data.showingPreviousResult) && <p className="text-xs text-muted-foreground" role="note">Se conserva el resultado anterior hasta que el nuevo reconocimiento termine correctamente.</p>}
    <div className="flex flex-wrap gap-1.5">
      {canProcess && <>
        <Button type="button" size="sm" variant={noText ? 'default' : 'outline'} disabled={action.isPending || ['pending','processing','disabled'].includes(data?.state)} onClick={() => action.mutate('balanced')}>{text ? 'Volver a reconocer' : 'Reconocer texto'}</Button>
        <Button size="sm" variant="outline" disabled={action.isPending || ['pending','processing'].includes(data?.state)} onClick={() => action.mutate('accurate')}>Alta precisión</Button>
      </>}
      {canCancel && ['pending','processing'].includes(data?.state) && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate('cancel')}>Cancelar</Button>}
      {text && <><Button size="sm" variant="outline" onClick={copy}>Copiar texto</Button><Button size="sm" variant="outline" onClick={download}>Descargar texto</Button></>}
    </div>
    {file.mimeType === 'application/pdf' && ['done', 'partial'].includes(data?.state) && <div className="space-y-2" aria-label="PDF con texto reconocido">
      <div className="flex flex-wrap gap-2">
        {canProcess && (!pdfCopy || ['failed', 'cancelled'].includes(pdfCopy.state)) && <Button size="sm" variant="outline" disabled={makePdf.isPending} onClick={() => makePdf.mutate()}>Generar PDF buscable</Button>}
        {pdfCopy?.state === 'done' && <Button size="sm" variant="outline" disabled={downloadPdf.isPending} onClick={() => downloadPdf.mutate()}>Descargar PDF con texto reconocido</Button>}
      </div>
      {['pending', 'processing'].includes(pdfCopy?.state) && <p role="status" className="text-xs text-muted-foreground">Generando el PDF buscable… El original no se modifica.</p>}
      {pdfCopy?.state === 'failed' && <p role="alert" className="text-xs text-destructive">{PDF_ERRORS[pdfCopy.errorCode] ?? 'No se pudo generar la copia.'}</p>}
      {pdfCopy?.state === 'done' && <p className="text-xs text-muted-foreground">Copia independiente con texto reconocido ({pdfCopy.ocrPages} de {pdfCopy.pages} páginas reconocidas).{pdfCopy.signed ? ' El original está firmado: la copia no conserva la validez de la firma.' : ''}</p>}
    </div>}
    {text ? <>
      <div className="flex items-center gap-1.5">
        <SearchInput className="min-w-0 flex-1" value={search} onChange={e => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder="Buscar en el texto…" />
        {viewer && search && <>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground" role="status">{viewer.count ? `${viewer.index + 1}/${viewer.count}` : '0'}</span>
          <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="Coincidencia anterior" disabled={!viewer.count} onClick={() => viewer.navigate(-1)}><ChevronUp className="h-4 w-4" /></Button>
          <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="Coincidencia siguiente" disabled={!viewer.count} onClick={() => viewer.navigate(1)}><ChevronDown className="h-4 w-4" /></Button>
        </>}
      </div>
      {viewer?.undisplayable && <p className="text-xs text-muted-foreground" role="note">{viewer.previewReady
        ? 'Este formato no se muestra directamente en el navegador: ves una copia compatible generada al reconocer el texto. El original no cambia y se puede descargar.'
        : 'Este formato no se muestra directamente en todos los navegadores. Vuelve a reconocer el texto para generar una vista compatible; el texto ya reconocido se puede buscar, leer y copiar aquí.'}</p>}
      {viewer?.coordinatesMissing && <p className="text-xs text-muted-foreground" role="note">Este resultado se generó sin coordenadas compatibles: el texto se puede buscar y copiar, pero no se señala sobre la imagen. Reprocesa el archivo para obtener la ubicación.</p>}
      {viewer?.textMode && <div className="space-y-1.5 rounded-lg bg-[hsl(var(--foreground)/0.05)] p-2" role="group" aria-label="Selección de texto reconocido">
        <p className="text-[11px] text-muted-foreground">Toca las palabras sobre la imagen para seleccionarlas; doble clic selecciona la línea.</p>
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant={viewer.selectionCount ? 'default' : 'outline'} disabled={!viewer.selectionCount} onClick={viewer.copySelection}>Copiar selección{viewer.selectionCount ? ` (${viewer.selectionCount})` : ''}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={viewer.selectAll}>Seleccionar todo</Button>
          {viewer.selectionCount > 0 && <Button type="button" size="sm" variant="ghost" onClick={viewer.clearSelection}>Limpiar</Button>}
        </div>
      </div>}
      <div className={`space-y-2 text-sm ${viewer ? '' : 'max-h-80 overflow-auto'}`} tabIndex={0}>
        {pages.map(page => <article key={page.unit} className="rounded-lg border border-[hsl(var(--foreground)/0.08)] bg-[hsl(var(--background)/0.45)] p-3">
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{page.reference} · {page.source === 'ocr' ? 'OCR' : 'Texto digital'}{page.confidence != null ? ` · Puntuación del reconocedor ${Math.round(page.confidence)} (sin calibrar)` : ''}</p>
          <p className="whitespace-pre-wrap break-words leading-relaxed select-text">{page.text}</p>
          {page.codes?.length > 0 && <dl className="mt-3 space-y-2 border-t pt-3" aria-label="Códigos decodificados">
            {page.codes.map((code, index) => <div key={index}>
              <dt className="text-xs font-medium text-muted-foreground">{code.format}</dt>
              <dd className="select-text break-all font-mono text-sm">{code.value}</dd>
            </div>)}
          </dl>}
        </article>)}
        {!pages.length && <EmptyState title="Sin coincidencias en el texto" />}
      </div>
    </> : data?.state === 'empty' ? <EmptyState title="No se detectó texto" description="La imagen se leyó correctamente, pero no contiene texto reconocible." /> : null}
  </section>;
}
