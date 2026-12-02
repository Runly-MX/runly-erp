import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, EmptyState, ErrorState, SearchInput } from '@runly/ui';
import { toast } from 'sonner';
import { runly } from '../../../lib/runly';
import { useAuth } from '../../../auth/AuthProvider';
import { useFileContent } from '../hooks/useFileContent';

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
  const text = (data?.pages ?? []).map(page => `${page.reference}\n${page.text}`).join('\n\n');
  const copy=async()=>{
    try {await navigator.clipboard.writeText(text);toast.success('Texto copiado');}
    catch {toast.error('No se pudo copiar. Puedes seleccionar el texto.');}
  };
  const pages = (data?.pages ?? []).filter(page => !search || page.text.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `${file.originalName}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const noText = !result.isLoading && !result.isError && ['unprocessed', 'cancelled', 'failed', undefined].includes(data?.state);
  return <section className={viewer ? 'space-y-3 p-3' : 'space-y-3 rounded-xl border p-3'} aria-label="Texto del archivo">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 className="text-sm font-semibold">Texto del archivo</h3>
      {result.isError ? null : <p role="status" className="text-xs text-muted-foreground">{result.isLoading ? 'Consultando…' : LABELS[data?.state] ?? 'Sin procesar'}{data?.state === 'processing' ? ` · ${data.progress}%` : ''}</p>}
    </div>
    {result.isError && <ErrorState message={result.error.message} />}
    {data?.state === 'disabled' && <p className="text-xs text-muted-foreground">El reconocimiento de texto no está activado para esta empresa. Un administrador puede activarlo en Configuración.</p>}
    {noText && <p className="text-xs text-muted-foreground">{canProcess ? 'Este archivo aún no tiene texto reconocido. Pulsa Reconocer texto para extraerlo; al terminar podrás seleccionarlo sobre la imagen.' : 'Este archivo aún no tiene texto reconocido.'}</p>}
    {['pending', 'processing'].includes(data?.state) && <p className="text-xs text-muted-foreground">Reconociendo el texto. Puedes cerrar el visor; el proceso continúa.</p>}
    <div className="flex flex-wrap gap-2">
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
      <SearchInput value={search} onChange={e => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder="Buscar en el texto…" />
      {viewer?.undisplayable && <p className="text-xs text-muted-foreground" role="note">Fotografía HEIC: se muestra una copia reducida generada por el servidor de imágenes (el original no cambia y se puede descargar). Si esa copia no está disponible en esta instalación, el texto reconocido sigue pudiéndose buscar, leer y copiar aquí.</p>}
      {viewer?.coordinatesMissing && <p className="text-xs text-muted-foreground" role="note">Este resultado se generó sin coordenadas compatibles: el texto se puede buscar y copiar, pero no se señala sobre la imagen. Reprocesa el archivo para obtener la ubicación.</p>}
      {viewer?.textMode && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Selección de texto reconocido">
        <Button size="sm" variant="outline" disabled={!viewer.selectionCount} onClick={viewer.copySelection}>Copiar selección ({viewer.selectionCount})</Button>
        <Button size="sm" variant="outline" onClick={viewer.selectAll}>Seleccionar todo</Button>
        <Button size="sm" variant="outline" disabled={!viewer.selectionCount} onClick={viewer.clearSelection}>Limpiar</Button>
        <span className="text-xs text-muted-foreground">Toca o haz clic en las palabras; doble clic selecciona la línea.</span>
      </div>}
      {viewer && <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" disabled={!viewer.count} onClick={()=>viewer.navigate(-1)}>Coincidencia anterior</Button><span className="text-xs" role="status">{viewer.count?`${viewer.index+1} de ${viewer.count}`:'Sin coincidencias'}</span><Button size="sm" variant="outline" disabled={!viewer.count} onClick={()=>viewer.navigate(1)}>Coincidencia siguiente</Button></div>}
      <div className="max-h-80 space-y-4 overflow-auto text-sm" tabIndex={0}>
        {pages.map(page => <article key={page.unit}><p className="text-xs text-muted-foreground">{page.reference} · {page.source === 'ocr' ? 'OCR' : 'Texto digital'}{page.confidence != null ? ` · Confianza heurística ${Math.round(page.confidence)}` : ''}</p><p className="whitespace-pre-wrap break-words select-text">{page.text}</p></article>)}
        {!pages.length && <EmptyState title="Sin coincidencias en el texto" />}
      </div>
    </> : data?.state === 'empty' ? <EmptyState title="No se detectó texto" /> : null}
  </section>;
}
