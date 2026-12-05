import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdvancedFileViewer, createUrlBatcher } from '@runly/ui';
import { toast } from 'sonner';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';
import { runly } from '../../../lib/runly';
import { useFileContent } from '../hooks/useFileContent';
import { findMatches, lineRange, selectedPageText } from '../lib/content-overlay';
import { needsDisplayCopy } from '../lib/content-causes';
import { FileContentPanel } from './FileContentPanel';
import { RecognizedTextLayer } from './RecognizedTextLayer';

const key = (unit, index) => `${unit}:${index}`;

export function FilesContentViewer({ initialQuery = '', ...props }) {
  const file = props.files?.[props.activeIndex];
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const variants = useMemo(() => createUrlBatcher(async (ids, variant) => {
    if (!token || !activeCompanyId) return {};
    return (await runly.files.batchSignedUrls(ids, token, { variant }))?.data ?? {};
  }), [token, activeCompanyId]);
  const content = useFileContent(file, props.open);
  const contentData = content.isError ? null : content.data?.data;
  const displayCopy = needsDisplayCopy(file, contentData?.media);
  const previewReady = Boolean(contentData?.displayPreview?.available);
  // The viewer requests a medium image and only its nearby filmstrip thumbnails. Originals a browser cannot render
  // (HEIC/HEIF/TIFF) use the display copy made when the photo was recognized; the original stays downloadable.
  const resolveVariant = useCallback(async (item, variant) => {
    if (!['content', 'card'].includes(variant) || !token) return null;
    if (variant === 'content' && item?.id === file?.id && displayCopy && previewReady) {
      const link = await runly.contentIntelligence.previewLink(item.id, token).catch(() => null);
      if (link?.data?.url) return link.data.url;
    }
    if (!/^image\//i.test(item?.mimeType ?? '') && !needsDisplayCopy(item)) return null;
    return variants(item.id, variant);
  }, [token, variants, file?.id, displayCopy, previewReady]);
  const [selection, setSelection] = useState({ fileId: null, query: '', index: 0 });
  const [textMode, setTextMode] = useState(false);
  const [picked, setPicked] = useState({ fileId: null, version: null, keys: [] });
  const publishedVersion = content.data?.data?.publishedAt ?? null;
  const current = selection.fileId === file?.id ? selection : { fileId: file?.id, query: initialQuery, index: 0 };
  const pages = useMemo(() => content.isError ? [] : content.data?.data?.pages ?? [], [content.isError, content.data]);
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
  const copy = async text => {
    try { await navigator.clipboard.writeText(text); toast.success('Texto copiado'); }
    catch { toast.error('No se pudo copiar. Usa el panel de texto para seleccionarlo.'); }
  };
  const selectAll = () => setKeys(pages.flatMap(page => Array.from({length: page.wordCount ?? page.words?.length ?? 0}, (_, i) => key(page.unit, i))));
  const viewer = { query: current.query, setQuery: query => setSelection({ fileId: file?.id, query, index: 0 }), count: matches.length, index,
    navigate: direction => setSelection({ ...current, query: current.query, index: (index + direction + matches.length) % Math.max(1, matches.length) }),
    textMode, selectionCount: keys.size, copySelection: () => copy(selectedText()), selectAll, clearSelection: () => setKeys([]),
    undisplayable: displayCopy, previewReady,
    coordinatesMissing: pages.some(page => (page.wordCount ?? page.words?.length ?? 0) > 0 && !page.engine?.canvas) };
  // Ctrl/Cmd+C copies the selected recognized words; Ctrl/Cmd+A selects all; Escape clears. Never while typing in a field.
  useEffect(() => {
    if (!props.open || !textMode) return undefined;
    const onKey = event => {
      if (/^(INPUT|TEXTAREA)$/.test(event.target?.tagName) || event.target?.isContentEditable) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'c' && keys.size && !window.getSelection()?.toString()) { event.preventDefault(); copy(selectedText()); }
      else if (mod && event.key.toLowerCase() === 'a') { event.preventDefault(); selectAll(); }
      else if (event.key === 'Escape' && keys.size) { event.stopPropagation(); setKeys([]); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const layer = (page, extra) => <RecognizedTextLayer file={file} page={page} publication={publishedVersion} textMode={textMode} active={active}
    matches={matches.filter(match => match.unit === page?.unit)} selected={new Set([...keys].filter(k => k.startsWith(`${page?.unit}:`)).map(k => Number(k.split(':')[1])))}
    onWord={toggle} onLine={pickLine} onRange={pickRange} {...extra} />;
  return <AdvancedFileViewer {...props} onResolveImageVariant={props.onResolveImageVariant ?? resolveVariant} contentPanelKinds={['image', 'pdf']} requestedPdfPage={active?.unit}
    textMode={{ active: textMode, onToggle: () => setTextMode(value => !value) }}
    renderSidePanel={source => <FileContentPanel file={source} viewer={viewer} />}
    renderImageOverlay={(_source, { naturalSize }) => layer(pages[0], { natural: naturalSize })}
    renderPdfOverlay={(_source, { pageNumber, rotation }) => layer(pages.find(page => page.unit === pageNumber), { rotation })}
  />;
}
