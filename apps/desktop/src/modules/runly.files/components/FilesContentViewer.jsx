import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdvancedFileViewerBase as AdvancedFileViewer, createUrlBatcher } from '@runly/ui';
import { toast } from 'sonner';
import { contentPageText } from '@runly/core/browser';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';
import { runly } from '../../../lib/runly';
import { useFileContent } from '../hooks/useFileContent';
import { findMatches, lineRange, selectedPageText } from '../lib/content-overlay';
import { needsDisplayCopy } from '../lib/content-causes';
import { FileContentPanel } from './FileContentPanel';
import { RecognizedTextLayer } from './RecognizedTextLayer';

const key = (unit, index) => `${unit}:${index}`;

export function FilesContentViewer({ initialQuery = '', files: sourceFiles, ...rest }) {
  // Recognized text is keyed by the file asset id; hosts such as galleries list their own row ids next to `fileAssetId`.
  const files = useMemo(() => sourceFiles?.map(f => (f?.fileAssetId && f.fileAssetId !== f.id ? { ...f, id: f.fileAssetId } : f)), [sourceFiles]);
  const props = { ...rest, files };
  const file = files?.[props.activeIndex];
  const { session } = useAuth();
  const token = session?.access_token;
  // Read through a ref: a token refresh must not hand the viewer a new resolver (that re-signs and swaps the open image).
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const hasToken = Boolean(token);
  const { activeCompanyId } = useActiveCompany();
  const variants = useMemo(() => createUrlBatcher(async (ids, variant) => {
    if (!tokenRef.current || !activeCompanyId) return {};
    return (await runly.files.batchSignedUrls(ids, tokenRef.current, { variant }))?.data ?? {};
  }), [activeCompanyId]);
  const content = useFileContent(file, props.open);
  // Only an access error hides the text; a transient refetch failure keeps the last result (and the display copy on screen).
  const denied = content.isError && (!content.data || [401, 403, 404].includes(content.error?.status));
  const contentData = denied ? null : content.data?.data;
  const displayCopy = needsDisplayCopy(file, contentData?.media);
  const previewReady = Boolean(contentData?.displayPreview?.available);
  // The viewer requests a medium image and only its nearby filmstrip thumbnails. Originals a browser cannot render
  // (HEIC/HEIF/TIFF) use the display copy made when the photo was recognized; the original stays downloadable.
  const resolveVariant = useCallback(async (item, variant) => {
    if (!['content', 'card'].includes(variant) || !tokenRef.current) return null;
    if (variant === 'content' && item?.id === file?.id && displayCopy && previewReady) {
      const link = await runly.contentIntelligence.previewLink(item.id, tokenRef.current).catch(() => null);
      if (link?.data?.url) return link.data.url;
    }
    if (!/^image\//i.test(item?.mimeType ?? '') && !needsDisplayCopy(item)) return null;
    return variants(item.id, variant);
  }, [hasToken, variants, file?.id, displayCopy, previewReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const [selection, setSelection] = useState({ fileId: null, query: '', index: 0 });
  const [textMode, setTextMode] = useState(false);
  const [picked, setPicked] = useState({ fileId: null, version: null, keys: [] });
  const publishedVersion = contentData?.publishedAt ?? null;
  const current = selection.fileId === file?.id ? selection : { fileId: file?.id, query: initialQuery, index: 0 };
  const pages = useMemo(() => contentData?.pages ?? [], [contentData]);
  const matches = useMemo(() => findMatches(pages, current.query), [pages, current.query]);
  const index = Math.min(current.index, Math.max(0, matches.length - 1));
  const active = matches[index];
  const keys = useMemo(() => new Set(picked.fileId === file?.id && picked.version === publishedVersion ? picked.keys : []), [picked, file?.id, publishedVersion]);
  const setKeys = useCallback(next => setPicked({ fileId: file?.id, version: publishedVersion, keys: [...next] }), [file?.id, publishedVersion]);
  const toggle = (unit, wordIndex) => { const next = new Set(keys); const k = key(unit, wordIndex); next.has(k) ? next.delete(k) : next.add(k); setKeys(next); };
  const dragBase = useRef(new Set());
  const pickRange = (unit, from, to, start) => {
    if (start) dragBase.current = new Set(keys);
    const next = new Set(dragBase.current);
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) next.add(key(unit, i));
    setKeys(next);
  };
  const pickLine = (unit, wordIndex, words) => { const [a, b] = lineRange(words, wordIndex); const next = new Set(keys); for (let i = a; i <= b; i++) next.add(key(unit, i)); setKeys(next); };
  const selectedText = () => pages.map(page => selectedPageText(page, new Set([...keys].filter(k => k.startsWith(`${page.unit}:`)).map(k => Number(k.split(':')[1]))))).filter(Boolean).join('\n');
  // One clipboard write per action; the success toast only after the write really succeeded.
  const copy = async text => {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); toast.success('Texto copiado', { id: 'viewer-copy', duration: 2000 }); }
    catch { toast.error('No se pudo copiar. Selecciona el texto en el panel y cópialo.', { id: 'viewer-copy' }); }
  };
  const allText = () => pages.map(page => contentPageText(page)).filter(text => text.trim()).join('\n\n');
  const selectAll = () => setKeys(pages.flatMap(page => Array.from({length: page.wordCount ?? page.words?.length ?? 0}, (_, i) => key(page.unit, i))));
  const viewer = { query: current.query, setQuery: query => setSelection({ fileId: file?.id, query, index: 0 }), count: matches.length, index,
    navigate: direction => setSelection({ ...current, query: current.query, index: (index + direction + matches.length) % Math.max(1, matches.length) }),
    textMode, selectionCount: keys.size, copySelection: () => copy(selectedText()), selectAll, clearSelection: () => setKeys([]),
    selected: keys, toggleWord: toggle, active, matches,
    undisplayable: displayCopy, previewReady,
    coordinatesMissing: pages.some(page => (page.wordCount ?? page.words?.length ?? 0) > 0 && !page.engine?.canvas) };
  // Ctrl/Cmd+A selects all recognized words; Escape clears the selection before anything else closes. Never while typing
  // in a field. Ctrl/Cmd+C is the viewer's contextual copy action (textMode.copySelection below), not handled here.
  useEffect(() => {
    if (!props.open || !textMode) return undefined;
    const onKey = event => {
      if (/^(INPUT|TEXTAREA)$/.test(event.target?.tagName) || event.target?.isContentEditable) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'a' && !event.target?.closest?.('[data-viewer-text-panel]')) { event.preventDefault(); selectAll(); }
      else if (event.key === 'Escape' && keys.size) { event.stopPropagation(); setKeys([]); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const layer = (page, extra) => <RecognizedTextLayer file={file} page={page} publication={publishedVersion} textMode={textMode} active={active}
    matches={matches.filter(match => match.unit === page?.unit)} selected={new Set([...keys].filter(k => k.startsWith(`${page?.unit}:`)).map(k => Number(k.split(':')[1])))}
    onWord={toggle} onLine={pickLine} onRange={pickRange} {...extra} />;
  return <AdvancedFileViewer {...props} onResolveImageVariant={props.onResolveImageVariant ?? resolveVariant} contentPanelKinds={['image', 'pdf']} requestedPdfPage={active?.unit}
    textMode={{ active: textMode, onChange: setTextMode, onToggle: () => setTextMode(value => !value), selectionCount: keys.size,
      copySelection: () => copy(selectedText()), copyAll: () => copy(allText()) }}
    renderSidePanel={source => <FileContentPanel file={source} viewer={viewer} />}
    renderImageOverlay={(_source, { naturalSize }) => layer(pages[0], { natural: naturalSize })}
    renderPdfOverlay={(_source, { pageNumber, rotation }) => layer(pages.find(page => page.unit === pageNumber), { rotation })}
  />;
}
