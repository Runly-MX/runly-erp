import { Fragment, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, ErrorState, SearchInput } from '@runly/ui';
import { ChevronDown, ChevronUp, Copy, Loader2, MoreHorizontal, ScanText } from "lucide-react";
import { toast } from 'sonner';
import { runly } from '../../../lib/runly';
import { useAuth } from '../../../auth/AuthProvider';
import { useFileContent } from '../hooks/useFileContent';
import { contentPageText } from '@runly/core/browser';
import { pageContainsQuery, sameLine } from '../lib/content-overlay';
import { contentCause } from '../lib/content-causes';
import { FileRecordLinks } from './FileRecordLinks';

const LABELS = { disabled: 'Procesamiento desactivado', unprocessed: 'Sin procesar', pending: 'Pendiente', processing: 'Procesando', done: 'Texto disponible',
  partial: 'Procesamiento parcial', empty: 'Sin texto detectable', failed: 'Error de procesamiento', unsupported: 'No compatible', cancelled: 'Cancelado' };

const PDF_ERRORS = { ENCRYPTED: 'El PDF está protegido con contraseña o cifrado: no se genera una copia.', NOT_NEEDED: 'Este PDF ya tiene texto seleccionable.',
  LIMIT: 'El PDF supera los límites de procesamiento.', RESOURCES: 'No hay recursos suficientes en el procesador.', TIMEOUT: 'La generación tardó demasiado.',
  DOWNLOAD: 'No se pudo leer el original.', UNSUPPORTED: 'No se pudo generar la copia de este PDF.', PARSER: 'No se pudo generar la copia de este PDF.', LEASE_EXPIRED: 'La generación se interrumpió. Inténtalo de nuevo.' };

const MAX_WORD_SPANS = 2500;

// Recognized words as selectable text, highlighted in sync with the image: a word selected on the image is marked here,
// and clicking a word here selects it on the image. Native text selection and copy keep working across the spans.
function PageWords({ page, viewer }) {
  const words = page.words ?? [];
  if (!words.length || words.length > MAX_WORD_SPANS) return <p className="whitespace-pre-wrap break-words leading-relaxed select-text">{page.text}</p>;
  const hits = new Set(viewer.matches.filter(match => match.unit === page.unit).flatMap(match => match.words.map(word => word.index)));
  const activeWords = new Set(viewer.active?.unit === page.unit ? viewer.active.words.map(word => word.index) : []);
  const lines = [];
  words.forEach((word, index) => { if (!index || !sameLine(words[index - 1], word)) lines.push([]); lines[lines.length - 1].push(index); });
  return <p className="break-words leading-relaxed select-text">{lines.map((line, lineIndex) => <span key={lineIndex} className="block">
    {line.map((index, position) => {
      const selected = viewer.selected.has(`${page.unit}:${index}`);
      return <Fragment key={index}>{position ? ' ' : ''}<span data-word={index} data-active-match={activeWords.has(index) ? '' : undefined}
        onClick={() => { if (window.getSelection()?.isCollapsed !== false) viewer.toggleWord(page.unit, index); }}
        className={`cursor-pointer rounded-[3px] ${selected ? 'bg-blue-500/25 text-foreground dark:bg-blue-400/30' : activeWords.has(index) ? 'bg-orange-400/45' : hits.has(index) ? 'bg-yellow-300/45 dark:bg-yellow-400/30' : 'hover:bg-[hsl(var(--foreground)/0.06)]'}`}>{words[index].text}</span></Fragment>;
    })}
  </span>)}</p>;
}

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
  const copy=async(value=text,label='Texto copiado')=>{
    try {await navigator.clipboard.writeText(value);toast.success(label,{id:'viewer-copy',duration:2000});}
    catch {toast.error('No se pudo copiar. Puedes seleccionar el texto.',{id:'viewer-copy'});}
  };
  // Search navigation brings the active match into view in the panel; the image itself is never moved by it.
  const listRef=useRef(null);
  const activeKey=viewer?.active?`${viewer.active.unit}:${viewer.active.words?.[0]?.index ?? viewer.active.codeIndex}`:'';
  useEffect(()=>{if(activeKey)listRef.current?.querySelector('[data-active-match]')?.scrollIntoView({block:'nearest'});},[activeKey]);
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
  const status = !result.isError && <p role="status" className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>
    {busy && <Loader2 className="h-3 w-3 animate-spin" />}{result.isLoading ? 'Consultando…' : LABELS[data?.state] ?? 'Sin procesar'}{data?.state === 'processing' ? ` · ${data.progress}%` : ''}
  </p>;
  const processing = ['pending','processing'].includes(data?.state);
  // Reprocessing and download: buttons in the detail panel; one "Más acciones" menu in the viewer, so the text stays in view.
  const secondary = [
    canProcess && { key: 'balanced', label: text ? 'Volver a reconocer' : 'Reconocer texto', disabled: action.isPending || processing || data?.state === 'disabled', run: () => action.mutate('balanced') },
    canProcess && { key: 'accurate', label: 'Alta precisión', disabled: action.isPending || processing, run: () => action.mutate('accurate') },
    canCancel && processing && { key: 'cancel', label: 'Cancelar', disabled: action.isPending, run: () => action.mutate('cancel') },
    text && { key: 'download', label: 'Descargar texto', run: download },
  ].filter(Boolean);
  return <section className={viewer ? 'space-y-3 p-3' : 'space-y-3 rounded-xl border p-3'} aria-label="Texto del archivo">
    {viewer ? <header className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">{status}</div>
      {noText && canProcess && <Button type="button" size="sm" disabled={action.isPending || data?.state === 'disabled'} onClick={() => action.mutate('balanced')}>Reconocer texto</Button>}
      {text && <Button type="button" size="sm" variant="outline" onClick={() => copy()}>Copiar todo</Button>}
      {secondary.length > 0 && <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="Más acciones del texto"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" style={{ zIndex: 200 }}>
          {secondary.map(item => <DropdownMenuItem key={item.key} disabled={item.disabled} onSelect={item.run}>{item.label}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>}
    </header> : <header className="flex items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary"><ScanText className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold leading-tight">Texto del archivo</h3>
        <div className="mt-1">{status}</div>
      </div>
    </header>}
    {result.isError && <ErrorState message={result.error.message} />}
    {data?.state === 'disabled' && <p className="text-xs text-muted-foreground">El reconocimiento de texto no está activado para esta empresa. Un administrador puede activarlo en Configuración.</p>}
    {noText && <p className="text-xs text-muted-foreground">{canProcess ? 'Este archivo aún no tiene texto reconocido. Pulsa Reconocer texto para extraerlo; al terminar podrás seleccionarlo sobre la imagen.' : 'Este archivo aún no tiene texto reconocido.'}</p>}
    {busy && <p className="text-xs text-muted-foreground">Reconociendo el texto. Puedes cerrar el visor; el proceso continúa.</p>}
    {!busy && cause && <div role="alert" className="space-y-1 rounded-md bg-[hsl(var(--foreground)/0.05)] p-2 text-xs">
      <p className="font-medium text-foreground">{cause.message}</p>
      {cause.retry && <p className="text-muted-foreground">{cause.retry}</p>}
    </div>}
    {data?.publishedAt && (busy || data.errorCode || data.showingPreviousResult) && <p className="text-xs text-muted-foreground" role="note">Se conserva el resultado anterior hasta que el nuevo reconocimiento termine correctamente.</p>}
    {!viewer && <div className="flex flex-wrap gap-1.5">
      {secondary.filter(item => item.key !== 'download').map(item => <Button key={item.key} type="button" size="sm" variant={item.key === 'balanced' && noText ? 'default' : 'outline'} disabled={item.disabled} onClick={item.run}>{item.label}</Button>)}
      {text && <><Button type="button" size="sm" variant="outline" onClick={() => copy()}>Copiar texto</Button><Button type="button" size="sm" variant="outline" onClick={download}>Descargar texto</Button></>}
    </div>}
    {/^[0-9a-f-]{36}$/i.test(String(file.id ?? '')) && <FileRecordLinks file={file} />}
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
      {viewer && (viewer.textMode || viewer.selectionCount > 0) && <div className="flex flex-wrap items-center gap-1.5 border-y border-[hsl(var(--border))] py-1.5" role="group" aria-label="Selección de texto reconocido">
        <span className="mr-auto text-xs text-muted-foreground" role="status">{viewer.selectionCount ? `${viewer.selectionCount} ${viewer.selectionCount === 1 ? 'palabra seleccionada' : 'palabras seleccionadas'}` : 'Toca palabras en la imagen o aquí; mantén pulsado o doble clic para la línea.'}</span>
        {viewer.selectionCount > 0 && <Button type="button" size="sm" onClick={viewer.copySelection}>Copiar selección</Button>}
        {viewer.selectionCount > 0 ? <Button type="button" size="sm" variant="ghost" onClick={viewer.clearSelection}>Limpiar</Button>
          : <Button type="button" size="sm" variant="ghost" onClick={viewer.selectAll}>Seleccionar todo</Button>}
      </div>}
      <div ref={listRef} className={`space-y-3 text-sm ${viewer ? '' : 'max-h-80 overflow-auto'}`} tabIndex={0}>
        {pages.map(page => <article key={page.unit} className={viewer ? '' : 'rounded-lg border border-[hsl(var(--foreground)/0.08)] bg-[hsl(var(--background)/0.45)] p-3'}>
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{page.reference} · {page.source === 'ocr' ? 'OCR' : 'Texto digital'}</p>
          {viewer ? <PageWords page={page} viewer={viewer} /> : <p className="whitespace-pre-wrap break-words leading-relaxed select-text">{page.text}</p>}
          {page.codes?.length > 0 && <dl className="mt-3 space-y-2 border-t pt-3" aria-label="Códigos decodificados">
            {page.codes.map((code, index) => <div key={index} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <dt className="text-xs font-medium text-muted-foreground">{code.format}</dt>
                <dd className="select-text break-all font-mono text-sm">{code.value}</dd>
              </div>
              <Button type="button" size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0" aria-label={`Copiar código ${code.format}`} title="Copiar código" onClick={() => copy(code.value, 'Código copiado')}><Copy className="h-3.5 w-3.5" /></Button>
            </div>)}
          </dl>}
          {page.confidence != null && <details className="mt-2 text-[11px] text-muted-foreground"><summary className="cursor-pointer select-none">Detalles técnicos</summary>
            <p className="mt-1">Puntuación del reconocedor {Math.round(page.confidence)} (sin calibrar){page.engine?.canvas ? ` · Lienzo ${page.engine.canvas.width}×${page.engine.canvas.height}` : ''}</p></details>}
        </article>)}
        {!pages.length && <EmptyState title="Sin coincidencias en el texto" />}
      </div>
    </> : data?.state === 'empty' ? <EmptyState title="No se detectó texto" description="La imagen se leyó correctamente, pero no contiene texto reconocible." /> : null}
  </section>;
}
