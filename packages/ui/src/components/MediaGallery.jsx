import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Columns3, Download, File as FileIcon, FileText, Film, Image as ImageIcon, Images, Layers, LayoutGrid, Music, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "../lib/utils.js";
import { useGridZoom } from "../hooks/useGridZoom.js";
import { cachedUrl, createUrlBatcher, forgetUrl, useNearViewport } from "../lib/lazy-media.js";
import { groupMedia } from "../lib/media-grouping.js";
import { AdvancedFileViewer } from "./AdvancedFileViewer.jsx";
import { getKindIcon } from "./FileVisual.jsx";
import { getFileKind, getKindAccent } from "../lib/file-kind.js";
import { Button } from "./Button.jsx";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "./ContextMenu.jsx";
import { Checkbox } from "./Checkbox.jsx";
import { EmptyState } from "./EmptyState.jsx";
import { FilterMenu } from "./FilterMenu.jsx";
import { Skeleton } from "./Skeleton.jsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./Table.jsx";
import { ViewModeSwitch } from "./ViewModeSwitch.jsx";
import { ColumnResizeHandle } from "./ColumnResizeHandle.jsx";
import { useColumnResize } from "../hooks/useColumnResize.js";
import { useMarqueeSelect } from "../hooks/useMarqueeSelect.jsx";
import { WindowedCollection } from './WindowedCollection.jsx';
import { needsDisplayCopy } from "@runly/core/browser";

// Reusable multimedia gallery: photos and documents from any record set, with
// Cuadrícula / Tarjetas / Tabla views, kind filter (todo / imágenes / archivos),
// grouping (by date, plus any `groupings` the screen defines), selection,
// download and a viewer that walks the visible sequence like Google Photos.
//
// items: [{ id, fileAssetId, name, mimeType, sizeBytes, date, groupId?, groupLabel? }]
// resolveSignedUrl(fileAssetId, variant?) -> Promise<url> (variant: "card" | "preview" | undefined = original)
// onDownload(items) -> Promise (receives the selection, or every visible item)
// groupings: extra groupings, [{ key: "group", label: "Por inventario" }] using groupId / groupLabel.
// Optional: views (subset of grid/cards/table), showKindFilter (false hides Todo/Imágenes/Archivos when the host already filters),
// selectionActions({ items, clear }) -> node rendered beside Descargar while something is selected,
// resolveSignedUrls(ids, variant) -> Promise<{ [id]: url }>: batch lookup for thumbnails (far fewer requests; preferred over one resolveSignedUrl call per tile).
// resolveSignedUrls(ids, variant) -> Promise<{ [id]: url }>: batched thumbnail lookup (one request per ~50 tiles instead of one each).
// onOpenItem(item) -> true when the host opened the item itself (e.g. an Office editor).
// contextMenu(item, group) -> [{ label, icon?, onClick, variant? }]: right-click / long-press menu of a tile, card or row
// (group = the whole selection when the item is part of it, else [item]). Without it, long-press selects.
// onItemsDragStart(event, items): makes SELECTED tiles draggable (e.g. into a folder); the host fills event.dataTransfer.
// Touch: long-press a tile to start selecting; while a selection exists a tap toggles instead of opening.

const KINDS = [
  { key: "all", label: "Todo" },
  { key: "image", label: "Imágenes" },
  { key: "file", label: "Archivos" },
];

// HEIC/HEIF/TIFF (also as application/octet-stream) are photos shown through their display copy.
const isImage = (item) => String(item.mimeType ?? "").startsWith("image/") || needsDisplayCopy(item);

function iconFor(mime) {
  const type = String(mime ?? "");
  if (type.startsWith("image/")) return ImageIcon;
  if (type.startsWith("video/")) return Film;
  if (type.startsWith("audio/")) return Music;
  if (type.includes("pdf") || type.startsWith("text/") || type.includes("document") || type.includes("sheet")) return FileText;
  return FileIcon;
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const dayKey = (value) => String(value ?? "").slice(0, 10);

// One small image per tile, loaded only while the tile is near the viewport and
// released (no <img>, so the decoded bitmap can be freed) once it is far away.
// `variant` is "tile" in the grid and "card" for the small cards/table thumbs;
// the original is only fetched by the viewer.
// `fit` (mosaic layout) keeps the photo's own proportions: the box starts square
// and takes the real ratio once the image loads; ratios are remembered so a
// remount does not jump.
const ratioCache = new Map();

// Grid tile for a non-image file: tinted with its kind color (Word blue, PDF red...),
// the kind icon, the extension and the file name.
export function FileTile({ item, className, compact }) {
  const kind = getFileKind({ mimeType: item.mimeType, name: item.name });
  const Icon = getKindIcon(kind);
  const accent = getKindAccent(kind);
  const ext = /\.([a-z0-9]{1,5})$/i.exec(String(item.name ?? ""))?.[1]?.toUpperCase();
  return (
    <div
      className={cn("relative flex flex-col items-center justify-center gap-1.5 overflow-hidden p-2", className)}
      style={{ color: accent, backgroundColor: `color-mix(in srgb, ${accent} 14%, hsl(var(--muted)))` }}
    >
      <Icon className={compact ? "h-1/3 w-1/3 min-h-4 min-w-4" : "h-10 w-10 sm:h-12 sm:w-12"} strokeWidth={1.5} aria-hidden="true" />
      {ext ? <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide" style={{ backgroundColor: `color-mix(in srgb, ${accent} 22%, transparent)` }}>{ext}</span> : null}
      {compact ? null : (
        <span className="absolute inset-x-0 bottom-0 truncate bg-[hsl(var(--background))]/70 px-2 py-1.5 text-center text-xs text-[hsl(var(--foreground))] backdrop-blur" title={item.name}>{item.name}</span>
      )}
    </div>
  );
}

export function MediaThumb({ item, resolveSignedUrl, variant = "card", className, fit = false }) {
  const cacheKey = `media|${item.fileAssetId}|${item.contentRevision ?? item.updatedAt ?? ''}|${variant}`;
  const [ref, near] = useNearViewport();
  const [resolved, setResolved] = useState(null);
  const url = resolved?.scope === resolveSignedUrl && resolved?.key === cacheKey ? resolved.url : null;
  const [ready, setReady] = useState(null);
  const [ratio, setRatio] = useState(() => ratioCache.get(item.fileAssetId) ?? 1);
  const [attempt, setAttempt] = useState(0);
  const image = isImage(item);
  const Icon = iconFor(item.mimeType);

  useEffect(() => {
    if (!image || !near || !item.fileAssetId) return undefined;
    let cancelled = false;
    let retry;
    cachedUrl(cacheKey, () => resolveSignedUrl(item.fileAssetId, variant), resolveSignedUrl).then((next) => {
      if (!cancelled && next) setResolved({ key: cacheKey, scope: resolveSignedUrl, url: next });
      else if (!cancelled && attempt < 2) retry = setTimeout(() => setAttempt(value => value + 1), 500 * (attempt + 1));
    });
    return () => { cancelled = true; clearTimeout(retry); };
  }, [image, near, item.fileAssetId, cacheKey, resolveSignedUrl, variant, attempt]);

  const show = image && near && url;
  return (
    <div ref={ref} style={fit ? { aspectRatio: image ? ratio : 1 } : undefined} className={cn("relative flex items-center justify-center overflow-hidden bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]", className)}>
      {show ? (
        <img
          src={url}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            setReady(url);
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (fit && w && h) {
              const next = Math.min(3, Math.max(1 / 3, w / h));
              ratioCache.set(item.fileAssetId, next);
              if (ratioCache.size > 512) ratioCache.delete(ratioCache.keys().next().value);
              setRatio(next);
            }
          }}
          onError={() => {
            // Expired or failed URL: ask again once instead of staying blank.
            forgetUrl(cacheKey, resolveSignedUrl);
            setResolved(null);
            setReady(null);
            setAttempt((n) => (n < 2 ? n + 1 : n));
          }}
          className={cn("h-full w-full object-cover transition-opacity duration-200 [@media(pointer:coarse)]:transition-none", ready === url ? "opacity-100" : "opacity-0")}
        />
      ) : (
        <Icon className="h-1/3 w-1/3 min-h-4 min-w-4 opacity-60" aria-hidden="true" />
      )}
    </div>
  );
}

// Long-press (touch/pen) selection. `handlers` go on the tappable element;
// `consumed()` tells the click handler the press already became a selection.
function useLongPress(onLongPress, ms = 450) {
  const timer = useRef(null);
  const fired = useRef(false);
  const origin = useRef(null);
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    handlers: {
      onPointerDown: (e) => {
        if (e.pointerType === "mouse") return;
        fired.current = false;
        origin.current = { x: e.clientX, y: e.clientY };
        cancel();
        timer.current = setTimeout(() => { fired.current = true; onLongPress(); navigator.vibrate?.(10); }, ms);
      },
      onPointerMove: (e) => {
        const start = origin.current;
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e) => { if (fired.current) e.preventDefault(); },
    },
    consumed: () => { const was = fired.current; fired.current = false; return was; },
  };
}

// Loads the next page by itself when scrolled near; the button stays as a fallback.
function LoadMore({ onLoadMore, loading }) {
  const ref = useRef(null);
  const latest = useRef({ onLoadMore, loading });
  latest.current = { onLoadMore, loading };
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting && !latest.current.loading) latest.current.onLoadMore?.(); },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading]);
  return (
    <div ref={ref} className="flex justify-center">
      <Button variant="outline" onClick={onLoadMore} loading={loading}>Cargar más</Button>
    </div>
  );
}

// Entries are computed only while the menu is open (the content mounts on open).
function MenuEntries({ build }) {
  return build().map((entry, index) => {
    const Icon = entry.icon;
    return (
      <div key={index}>
        {entry.variant === "destructive" && <ContextMenuSeparator />}
        <ContextMenuItem
          // A dialog opened in the tick a Radix menu closes leaves the page unclickable.
          onSelect={() => setTimeout(entry.onClick, 80)}
          className={entry.variant === "destructive" ? "text-destructive focus:bg-destructive/10 focus:text-destructive" : undefined}
        >
          {Icon && <Icon />}
          {entry.label}
        </ContextMenuItem>
      </div>
    );
  });
}

function ItemContextMenu({ build, onOpen, children }) {
  if (!build) return children;
  return (
    <ContextMenu onOpenChange={(open) => open && onOpen?.()}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <MenuEntries build={build} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function ZoomButton({ Icon, label, onClick, disabled, active }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-10 w-10 items-center justify-center transition-colors duration-150 disabled:opacity-40 sm:h-9 sm:w-9",
        active ? "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]/60 hover:text-[hsl(var(--foreground))]",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function SelectBox({ checked, onChange, label, className, shiftHeld }) {
  return (
    <span
      className={cn("rounded-md bg-[hsl(var(--background))]/80 p-1 backdrop-blur", className)}
      onClickCapture={(e) => { if (shiftHeld) shiftHeld.current = e.shiftKey; }}
      onClick={(e) => e.stopPropagation()}
    >
      <Checkbox checked={checked} onCheckedChange={onChange} aria-label={label} />
    </span>
  );
}

function MediaTile({ item, isSelected, selecting, resolveSignedUrl, onOpen, onToggle, shiftHeld, onDragStart, hasMenu, fit = false, dense = false }) {
  const press = useLongPress(hasMenu ? () => {} : onToggle);
  return (
    <div className="group relative" data-media-id={item.id} data-selected={isSelected} draggable={Boolean(onDragStart && isSelected)} onDragStart={onDragStart}>
      {item.disabled ? <span className="pointer-events-none absolute right-1.5 top-1.5 z-10 rounded-md bg-[hsl(var(--background))]/85 px-1.5 py-0.5 text-[10px] font-medium text-[hsl(var(--muted-foreground))] backdrop-blur">Deshabilitado</span> : null}
      <button
        type="button"
        {...press.handlers}
        onClick={(e) => { if (!press.consumed()) onOpen(e); }}
        className={cn(item.disabled && "opacity-50", "block w-full select-none overflow-hidden border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]/40 [-webkit-touch-callout:none]", dense ? "rounded-md" : "rounded-xl", isSelected ? "border-(--brand-primary) ring-2 ring-(--brand-primary)/40" : "border-[hsl(var(--border))]")}
      >
        {isImage(item)
          ? <MediaThumb item={item} resolveSignedUrl={resolveSignedUrl} variant={fit ? "tilefit" : "tile"} fit={fit} className={fit ? "w-full" : "aspect-square w-full"} />
          : <FileTile item={item} compact={dense} className="aspect-square w-full" />}
      </button>
      <SelectBox
        shiftHeld={shiftHeld}
        checked={isSelected}
        onChange={onToggle}
        label={`Seleccionar ${item.name}`}
        className={cn("absolute left-1.5 top-1.5", selecting ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100")}
      />
    </div>
  );
}

function MediaCard({ item, isSelected, resolveSignedUrl, onOpen, onToggle, onOpenGroup, openGroupLabel, shiftHeld, onDragStart, hasMenu }) {
  const press = useLongPress(hasMenu ? () => {} : onToggle);
  return (
    <div data-media-id={item.id} data-selected={isSelected} draggable={Boolean(onDragStart && isSelected)} onDragStart={onDragStart} className={cn("group relative flex items-center gap-3 rounded-xl border bg-[hsl(var(--card))] p-2.5", isSelected ? "border-(--brand-primary)" : "border-[hsl(var(--border))]")}>
      <button type="button" {...press.handlers} onClick={(e) => { if (!press.consumed()) onOpen(e); }} className="shrink-0 select-none overflow-hidden rounded-lg [-webkit-touch-callout:none]">
        <MediaThumb item={item} resolveSignedUrl={resolveSignedUrl} className="h-16 w-16" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{item.name}</p>
        <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{[item.groupLabel, formatBytes(item.sizeBytes)].filter(Boolean).join(" · ")}</p>
        {onOpenGroup && item.groupId ? (
          <button type="button" onClick={() => onOpenGroup(item)} className="text-xs text-(--brand-primary) hover:underline">{openGroupLabel}</button>
        ) : null}
      </div>
      <SelectBox shiftHeld={shiftHeld} checked={isSelected} onChange={onToggle} label={`Seleccionar ${item.name}`} />
    </div>
  );
}

export function MediaGallery({
  items = [],
  loading = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  resolveSignedUrl,
  onDownload,
  groupings = [],
  onOpenGroup,
  openGroupLabel = "Ver registro",
  storageKey,
  toolbarStart = null,
  emptyTitle = "Sin archivos",
  emptyDescription = "Aquí aparecen las fotos y documentos adjuntos.",
  onKindChange,
  showKindFilter = true,
  views = ["grid", "cards", "table"],
  selectionActions = null,
  onOpenItem = null,
  resolveSignedUrls = null,
  // "desc" | "asc" by date; the toggle shows only with onSortDirChange (the caller re-queries).
  sortDir = "desc",
  onSortDirChange = null,
  contextMenu = null,
  onItemsDragStart = null,
}) {
  const thumbResolver = useMemo(
    () => (resolveSignedUrls ? createUrlBatcher(resolveSignedUrls) : resolveSignedUrl),
    [resolveSignedUrls, resolveSignedUrl],
  );
  const resize = useColumnResize(`media-${storageKey ?? "table"}`);
  const storedKey = storageKey ? `runly-media-${storageKey}` : null;
  const read = (name, fallback) => {
    try { return (storedKey && localStorage.getItem(`${storedKey}-${name}`)) || fallback; } catch { return fallback; }
  };
  const write = (name, value) => { try { if (storedKey) localStorage.setItem(`${storedKey}-${name}`, value); } catch { /* storage blocked */ } };

  const groupingOptions = useMemo(
    () => [{ key: "date", label: "Por fecha" }, ...groupings, { key: "none", label: "Todas" }],
    [groupings],
  );
  const [view, setView] = useState(() => read("view", "grid"));
  const [layout, setLayout] = useState(() => (read("layout", "uniform") === "masonry" ? "masonry" : "uniform"));
  const zoom = useGridZoom({
    enabled: view === "grid",
    initial: read("columns", ""),
    onPersist: (value) => write("columns", String(value)),
  });
  const [kind, setKind] = useState("all");
  const [grouping, setGrouping] = useState(() => {
    const saved = read("grouping", "date");
    return groupingOptions.some((o) => o.key === saved) ? saved : "date";
  });
  const [selected, setSelected] = useState(() => new Set());
  const [downloading, setDownloading] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(-1);

  const visible = useMemo(
    () => items.filter((item) => kind === "all" || (kind === "image") === isImage(item)),
    [items, kind],
  );
  const groups = useMemo(() => groupMedia(visible, grouping, sortDir), [visible, grouping, sortDir]);
  // Viewer sequence = what the user sees, group after group.
  const sequence = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const indexById = useMemo(() => new Map(sequence.map((item, i) => [item.id, i])), [sequence]);

  const selectedItems = sequence.filter((item) => selected.has(item.id));
  const grids = useRef(new Map());
  // Drag an area to select tiles (mouse); from any point, including on a tile.
  const marquee = useMarqueeSelect({
    hitTest: view === 'grid' && layout === 'uniform' ? area => {
      const origin = marquee.containerRef.current.getBoundingClientRect();
      return [...grids.current.values()].flatMap(grid => {
        const box = grid.element.getBoundingClientRect();
        return grid.hitTest({ ...area, left: area.left - (box.left - origin.left), top: area.top - (box.top - origin.top) });
      });
    } : undefined,
    itemSelector: "[data-media-id]",
    idAttr: "mediaId",
    ignoreSelector: "[role=checkbox],input,a,header button,[data-media-id][data-selected=true]",
    getSelectedIds: () => [...selected],
    onSelect: (ids) => setSelected(new Set(ids)),
  });
  // The zoom (pinch) hook and the marquee both need the body element and its pointer events.
  const { ref: zoomRef, onPointerDown: zoomPointerDown, ...zoomRest } = zoom.containerProps;
  const zoomRefLatest = useRef(zoomRef);
  zoomRefLatest.current = zoomRef;
  const setBody = useCallback((node) => {
    marquee.containerRef.current = node;
    zoomRefLatest.current?.(node);
  }, [marquee.containerRef]);
  // Shift+click selects the range from the last toggled item (Google Photos style).
  const anchor = useRef(null);
  const shiftHeld = useRef(false);
  const pick = (item, shift = shiftHeld.current) => {
    shiftHeld.current = false;
    const from = anchor.current != null ? indexById.get(anchor.current) : undefined;
    const to = indexById.get(item.id);
    anchor.current = item.id;
    if (shift && from !== undefined && to !== undefined) {
      setMany(sequence.slice(Math.min(from, to), Math.max(from, to) + 1), true);
    } else {
      toggle(item.id);
    }
  };
  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const setMany = (list, on) => setSelected((prev) => {
    const next = new Set(prev);
    list.forEach((item) => (on ? next.add(item.id) : next.delete(item.id)));
    return next;
  });

  async function download() {
    const list = selectedItems.length ? selectedItems : sequence;
    if (!list.length || !onDownload) return;
    setDownloading(true);
    try { await onDownload(list); } finally { setDownloading(false); }
  }

  const viewerFiles = useMemo(
    () => sequence.map((item) => ({ id: item.id, fileAssetId: item.fileAssetId, originalName: item.name, mimeType: item.mimeType, sizeBytes: item.sizeBytes, contentRevision: item.contentRevision })),
    [sequence],
  );
  const resolveViewerUrl = useCallback(file => resolveSignedUrl(file?.fileAssetId), [resolveSignedUrl]);
  const resolveViewerVariant = useCallback((file, variant) => file?.fileAssetId ? thumbResolver(file.fileAssetId, variant) : null, [thumbResolver]);

  // Same filter menu as the inventory list: "Tipo" and "Agrupar por" (default: by date, so it is not listed).
  const filterSpecs = [
    ...(showKindFilter ? [{ key: "kind", label: "Tipo", type: "select", icon: Images, options: KINDS.filter((k) => k.key !== "all").map((k) => ({ value: k.key, label: k.label })) }] : []),
    { key: "grouping", label: "Agrupar por", type: "select", icon: Layers, options: groupingOptions.filter((o) => o.key !== "date").map((o) => ({ value: o.key, label: o.label })) },
  ];

  // Tap = open (or toggle while a selection exists); long-press = select.
  const open = (item, event) => {
    if (event?.shiftKey) { pick(item, true); return; }
    if (selected.size) { pick(item, false); return; }
    if (onOpenItem?.(item)) return;
    setViewerIndex(indexById.get(item.id) ?? 0);
  };

  const tileProps = (item) => ({
    item,
    isSelected: selected.has(item.id),
    selecting: selected.size > 0,
    resolveSignedUrl: thumbResolver,
    onOpen: (event) => open(item, event),
    onToggle: () => pick(item),
    shiftHeld,
    hasMenu: Boolean(contextMenu),
    onDragStart: onItemsDragStart
      ? (event) => onItemsDragStart(event, selected.has(item.id) ? selectedItems : [item])
      : null,
  });
  // Right-click / long-press: the item joins the selection first (alone, unless it already belongs to it).
  const menuFor = (item) => (contextMenu ? () => contextMenu(item, selected.has(item.id) ? selectedItems : [item]) : null);
  // `contents` wrapper: the tile/card components do not forward the trigger's props to a DOM node.
  const withMenu = (item, node, wrap = true) => (
    <ItemContextMenu key={item.id} build={menuFor(item)} onOpen={() => !selected.has(item.id) && setSelected(new Set([item.id]))}>
      {wrap ? <div className="contents">{node}</div> : node}
    </ItemContextMenu>
  );
  const dense = zoom.columns >= 7;
  // renderTile is also WindowedCollection's renderItem(item, index): `fit` must be an explicit boolean, never the index.
  const renderTile = (item, fit = false) => withMenu(item, <MediaTile {...tileProps(item)} fit={fit === true} dense={dense} />);
  const gap = dense ? 4 : 8;
  // Mosaic: each tile is assigned to a column once (the shortest at that moment) and
  // never moves afterwards, so late-loading photos only grow in place instead of
  // reshuffling the whole layout.
  const placement = useRef({ columns: 0, map: new Map() });
  if (placement.current.columns !== zoom.columns) placement.current = { columns: zoom.columns, map: new Map() };
  const masonryColumns = (list) => {
    const cols = Array.from({ length: zoom.columns }, () => ({ items: [], height: 0 }));
    const map = placement.current.map;
    list.forEach((item) => {
      let index = map.get(item.id);
      if (index === undefined) {
        index = cols.reduce((best, col, i) => (col.height < cols[best].height ? i : best), 0);
        map.set(item.id, index);
      }
      cols[index].items.push(item);
      cols[index].height += 1 / (isImage(item) ? ratioCache.get(item.fileAssetId) ?? 1 : 1);
    });
    return cols;
  };
  const renderGrid = (list) => (layout === "masonry" ? (
    <div className="flex items-start" style={{ gap }}>
      {masonryColumns(list).map((col, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col" style={{ gap }}>{col.items.map((item) => renderTile(item, true))}</div>
      ))}
    </div>
  ) : (
    <WindowedCollection items={list} columns={zoom.columns} gap={gap} renderItem={renderTile}
      ref={grid => { if (grid) grids.current.set(list, grid); else grids.current.delete(list); }} />
  ));
  const renderCard = (item) => withMenu(item, <MediaCard {...tileProps(item)} onOpenGroup={onOpenGroup} openGroupLabel={openGroupLabel} />);

  const renderTable = (list) => (
    <div className="overflow-clip rounded-2xl surface-card">
      <Table {...resize.tableProps(["select", "thumb", "name", "group", "size", "date"])}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="relative w-10" {...resize.headerProps("select")}><Checkbox checked={list.every((i) => selected.has(i.id)) ? true : list.some((i) => selected.has(i.id)) ? "indeterminate" : false} onCheckedChange={(on) => setMany(list, Boolean(on))} aria-label="Seleccionar grupo" /></TableHead>
            <TableHead className="relative w-16" {...resize.headerProps("thumb")} />
            {[
              ["name", "Nombre"],
              ["group", groupings[0]?.label?.replace(/^Por /, "").replace(/^./, (c) => c.toUpperCase()) ?? "Origen"],
              ["size", "Tamaño"],
              ["date", "Fecha"],
            ].map(([key, label]) => (
              <TableHead key={key} className="relative" {...resize.headerProps(key)}>
                {label}
                <ColumnResizeHandle {...resize.handleProps(key)} />
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.map((item) => (
            withMenu(item, <TableRow data-media-id={item.id} className="cursor-pointer" onClick={(e) => open(item, e)}>
              <TableCell onClickCapture={(e) => { shiftHeld.current = e.shiftKey; }} onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(item.id)} onCheckedChange={() => pick(item)} aria-label={`Seleccionar ${item.name}`} /></TableCell>
              <TableCell><MediaThumb item={item} resolveSignedUrl={thumbResolver} className="h-10 w-10 rounded-lg" /></TableCell>
              <TableCell className="max-w-64 truncate font-medium">{item.name}</TableCell>
              <TableCell className="max-w-48 truncate text-[hsl(var(--muted-foreground))]">{item.groupLabel ?? ""}</TableCell>
              <TableCell className="tabular-nums text-[hsl(var(--muted-foreground))]">{formatBytes(item.sizeBytes)}</TableCell>
              <TableCell className="tabular-nums text-[hsl(var(--muted-foreground))]">{dayKey(item.date).split("-").reverse().join("/")}</TableCell>
            </TableRow>, false)
          ))}
        </TableBody>
      </Table>
    </div>
  );

  const body = () => {
    if (loading) {
      return <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square w-full rounded-xl" />)}</div>;
    }
    if (!visible.length) return <EmptyState icon={Images} title={emptyTitle} description={emptyDescription} />;
    return (
      <div
        {...zoomRest}
        ref={setBody}
        onPointerDown={(e) => {
          zoomPointerDown?.(e);
          marquee.onPointerDown(e);
        }}
        className={cn("relative space-y-6", view === "grid" && "touch-pan-y")}
      >
        {marquee.marqueeNode}
        {groups.map((group) => (
          <section key={group.id} className="space-y-3">
            {group.label ? (
              <header className="flex items-center gap-3">
                <SelectBox
                  checked={group.items.every((i) => selected.has(i.id))}
                  onChange={(on) => setMany(group.items, Boolean(on))}
                  label={`Seleccionar ${group.label}`}
                  className="bg-transparent p-0"
                />
                {onOpenGroup && grouping !== "date" && grouping !== "none" ? (
                  <button
                    type="button"
                    onClick={() => onOpenGroup(group.items[0])}
                    title={openGroupLabel}
                    className="truncate text-left text-sm font-semibold capitalize hover:text-(--brand-primary) hover:underline focus-visible:outline-none focus-visible:underline"
                  >
                    {group.label}
                  </button>
                ) : (
                  <h3 className="text-sm font-semibold capitalize">{group.label}</h3>
                )}
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{group.items.length}</span>
              </header>
            ) : null}
            {view === "table" ? renderTable(group.items) : null}
            {view === "cards" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{group.items.map(renderCard)}</div> : null}
            {view === "grid" ? renderGrid(group.items) : null}
          </section>
        ))}
        {hasMore ? <LoadMore onLoadMore={onLoadMore} loading={loadingMore} /> : null}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {toolbarStart}
        <div className="-mx-4 flex max-w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 sm:mx-0 sm:max-w-full sm:flex-wrap sm:overflow-visible sm:px-0 max-sm:basis-full">
          <FilterMenu filters={filterSpecs} value={{ kind: kind === "all" ? "" : kind, grouping: grouping === "date" ? "" : grouping }} onChange={(next) => {
            const nextKind = next.kind || "all";
            if (nextKind !== kind) { setKind(nextKind); onKindChange?.(nextKind); }
            const nextGrouping = next.grouping || "date";
            if (nextGrouping !== grouping) { setGrouping(nextGrouping); write("grouping", nextGrouping); }
          }} />
          {onSortDirChange ? (
            <Button variant="outline" size="sm" className="shrink-0" onClick={() => onSortDirChange(sortDir === "asc" ? "desc" : "asc")} title="Cambiar el orden por fecha">
              {sortDir === "asc" ? <ArrowUpNarrowWide className="h-4 w-4 sm:mr-1.5" /> : <ArrowDownWideNarrow className="h-4 w-4 sm:mr-1.5" />}
              <span className="max-sm:sr-only">{sortDir === "asc" ? "Más antiguos" : "Más recientes"}</span>
            </Button>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {selected.size ? <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Quitar ({selected.size})</Button> : null}
          {selected.size && selectionActions ? selectionActions({ items: selectedItems, clear: () => setSelected(new Set()) }) : null}
          {onDownload ? (
            <Button variant="outline" size="sm" onClick={download} loading={downloading} disabled={!sequence.length} aria-label={selected.size ? "Descargar selección" : "Descargar todo"}>
              <Download className="h-4 w-4 sm:mr-1.5" />
              <span className="max-sm:sr-only">{selected.size ? `Descargar selección (${selected.size})` : "Descargar todo"}</span>
            </Button>
          ) : null}
          {view === "grid" && views.includes("grid") ? (
            <>
              <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-card [@media(hover:none)]:hidden">
                <ZoomButton label="Tiles más grandes" disabled={!zoom.canZoomIn} onClick={zoom.zoomIn} Icon={ZoomIn} />
                <ZoomButton label="Tiles más pequeños" disabled={!zoom.canZoomOut} onClick={zoom.zoomOut} Icon={ZoomOut} />
              </div>
              <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-card">
                <ZoomButton label="Cuadrícula uniforme" active={layout === "uniform"} onClick={() => { setLayout("uniform"); write("layout", "uniform"); }} Icon={LayoutGrid} />
                <ZoomButton label="Mosaico (proporción original)" active={layout === "masonry"} onClick={() => { setLayout("masonry"); write("layout", "masonry"); }} Icon={Columns3} />
              </div>
            </>
          ) : null}
          {views.length > 1 ? <ViewModeSwitch modes={views} value={views.includes(view) ? view : views[0]} onChange={(mode) => { setView(mode); write("view", mode); }} /> : null}
        </div>
      </div>
      {body()}
      {viewerIndex >= 0 && <AdvancedFileViewer
        open={viewerIndex >= 0}
        onOpenChange={(open) => { if (!open) setViewerIndex(-1); }}
        files={viewerFiles}
        activeIndex={Math.max(0, viewerIndex)}
        onIndexChange={setViewerIndex}
        onResolveSignedUrl={resolveViewerUrl}
        onResolveImageVariant={resolveViewerVariant}
      />}
    </div>
  );
}
