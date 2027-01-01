// Photos of a record: one fixed-height stage plus a sortable thumbnail row. Presentational.
import { useRef, useState } from "react";
import { DndContext, closestCenter } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronLeft, ChevronRight, ImageIcon, ImagePlus, Star, ZoomIn } from "lucide-react";
import { Skeleton } from "../components/Skeleton.jsx";
import { PhotoContextMenu } from "../components/attachments/PhotoMenu.jsx";
import { DND_ACCESSIBILITY, PhotoDragOverlay, SORT_TRANSITION, usePhotoSensors } from "../components/attachments/photo-dnd.jsx";
import { cn } from "../lib/utils.js";

const MAX_THUMBS = 5;
const SWIPE = 40;
const STAGE = "h-60 rounded-xl @3xl:h-[320px]";
const TILE =
  "relative flex h-[52px] w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[hsl(var(--muted))] text-sm font-medium text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]";
const NAV =
  "glass-chip absolute top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100";

function Thumb({ file, url, selected, isCover, draggable, label, onSelect, onError, buttonRef, menu, header }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: file.fileAssetId,
    disabled: { draggable: !draggable },
    transition: SORT_TRANSITION,
  });
  const button = (
    <button
      {...(draggable ? listeners : {})}
      ref={(node) => {
        setNodeRef(node);
        buttonRef(node);
      }}
      type="button"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-pressed={selected}
      aria-label={label}
      title={draggable ? "Arrastra para ordenar" : undefined}
      onClick={onSelect}
      className={cn(
        TILE,
        "motion-reduce:transition-none!",
        draggable && "cursor-grab touch-manipulation select-none [-webkit-touch-callout:none]",
        selected && "ring-2 ring-(--brand-primary) ring-offset-2 ring-offset-[hsl(var(--background))]",
        isDragging && "border-2 border-dashed border-[var(--brand-primary)]/50 bg-[var(--brand-primary)]/10 *:opacity-0",
      )}
    >
      {url ? (
        <img src={url} alt="" draggable={false} onError={onError} className="h-full w-full object-cover" />
      ) : (
        <ImageIcon className="h-4 w-4" aria-hidden="true" />
      )}
      {isCover ? (
        <span className="glass-chip absolute bottom-0.5 left-0.5 flex h-4 w-4 items-center justify-center rounded-full" aria-hidden="true">
          <Star className="h-2.5 w-2.5 fill-current" />
        </span>
      ) : null}
    </button>
  );
  return menu.length ? (
    <PhotoContextMenu entries={menu} header={header}>
      {button}
    </PhotoContextMenu>
  ) : (
    button
  );
}

export function RecordGallery({ title, files, index, mainUrl, thumbUrls, loading, onSelect, onOpen, onAddPhotos = null, onImageError = null, onSetCover = null, coverAction = "", coverPill = "", coverId = null, onReorder = null, menuFor = () => [] }) {
  const thumbs = useRef([]);
  const swipe = useRef({ start: null, done: false });
  const sensors = usePhotoSensors();
  const [activeId, setActiveId] = useState(null);
  const total = files.length;
  const shown = files.slice(0, MAX_THUMBS);
  const assetId = files[index]?.fileAssetId;
  const backdrop = thumbUrls[assetId] ?? mainUrl;
  const alt = (position) => `Foto ${position + 1} de ${title || "este registro"}`;
  const step = (by) => onSelect((index + by + total) % total);
  const onKeyDown = (event) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    // Keys from the portalled right-click menu bubble here too.
    if (!by || total < 2 || !event.currentTarget.contains(event.target)) return;
    event.preventDefault();
    const next = (Math.min(index, shown.length - 1) + by + shown.length) % shown.length;
    onSelect(next);
    thumbs.current[next]?.focus();
  };
  const onPointerDown = (event) => {
    swipe.current = { start: event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null, done: false };
  };
  const onPointerUp = (event) => {
    const { start } = swipe.current;
    if (!start || total < 2) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
    swipe.current.done = true;
    step(dx < 0 ? 1 : -1);
  };

  return (
    <div className="min-w-0 space-y-2">
      {loading ? (
        <>
          <Skeleton className={cn(STAGE, "w-full")} />
          <div className="flex gap-2">
            {[0, 1, 2, 3].map((slot) => (
              <Skeleton key={slot} className="h-[52px] w-16 rounded-lg" />
            ))}
          </div>
        </>
      ) : (
        <div className={cn(STAGE, "group relative isolate overflow-hidden bg-[hsl(var(--muted))]")}>
          {backdrop ? (
            <img src={backdrop} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl saturate-150" />
          ) : null}
          <button
            type="button"
            onClick={() => {
              if (!swipe.current.done) onOpen(index);
            }}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            className="relative flex h-full w-full touch-pan-y cursor-zoom-in items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]"
            aria-label={`Ampliar foto ${index + 1} de ${title || "este registro"}`}
          >
            {mainUrl ? (
              <img
                key={assetId}
                src={mainUrl}
                alt={alt(index)}
                draggable={false}
                onError={() => onImageError?.(files[index], "card")}
                className="h-full w-full object-contain animate-in fade-in-0 duration-200 motion-reduce:animate-none"
              />
            ) : (
              <ZoomIn className="h-8 w-8 opacity-40" aria-hidden="true" />
            )}
          </button>
          {total > 1 ? (
            <>
              <button type="button" className={cn(NAV, "left-2")} onClick={() => step(-1)} aria-label="Foto anterior">
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button type="button" className={cn(NAV, "right-2")} onClick={() => step(1)} aria-label="Foto siguiente">
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </>
          ) : null}
          {onSetCover ? (
            <button
              type="button"
              onClick={onSetCover}
              className="glass-chip absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white pointer-coarse:py-2.5"
            >
              <Star className="h-3.5 w-3.5" aria-hidden="true" />
              {coverAction}
            </button>
          ) : null}
          {total > 1 ? (
            <span className="glass-chip pointer-events-none absolute bottom-2 right-2 rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums">
              {index + 1} de {total}
            </span>
          ) : null}
        </div>
      )}
      {!loading && (total > 1 || onAddPhotos) ? (
        <div className="flex flex-wrap gap-2 p-1" role="group" aria-label="Fotos" onKeyDown={onKeyDown}>
          {total > 1 ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              accessibility={DND_ACCESSIBILITY}
              onDragStart={({ active }) => setActiveId(active.id)}
              onDragCancel={() => setActiveId(null)}
              onDragEnd={({ active, over }) => {
                setActiveId(null);
                const from = files.findIndex((file) => file.fileAssetId === active.id);
                const to = files.findIndex((file) => file.fileAssetId === over?.id);
                if (from >= 0 && to >= 0) onReorder?.(from, to);
              }}
            >
              <SortableContext items={shown.map((file) => file.fileAssetId)} strategy={rectSortingStrategy}>
                {shown.map((file, position) => (
                  <Thumb
                    key={file.fileAssetId}
                    file={file}
                    url={thumbUrls[file.fileAssetId]}
                    selected={position === index}
                    isCover={file.id === coverId}
                    draggable={Boolean(onReorder) && !file.external && !file.linked}
                    label={alt(position)}
                    onSelect={() => onSelect(position)}
                    onError={() => onImageError?.(file, "card")}
                    buttonRef={(node) => {
                      thumbs.current[position] = node;
                    }}
                    menu={menuFor(file, position)}
                    header={{
                      name: file.originalName,
                      thumbUrl: thumbUrls[file.fileAssetId],
                      position: position + 1,
                      total,
                      coverText: file.id === coverId ? coverPill : null,
                    }}
                  />
                ))}
              </SortableContext>
              <PhotoDragOverlay src={activeId ? (thumbUrls[activeId] ?? null) : undefined} className="rounded-lg" />
            </DndContext>
          ) : null}
          {total > MAX_THUMBS ? (
            <button type="button" className={TILE} onClick={() => onOpen(MAX_THUMBS)} aria-label={`Ver ${total - MAX_THUMBS} fotos más`}>
              +{total - MAX_THUMBS}
            </button>
          ) : null}
          {onAddPhotos ? (
            <button
              type="button"
              className={cn(TILE, "border border-dashed border-[hsl(var(--border))] bg-transparent")}
              onClick={onAddPhotos}
              aria-label="Agregar fotos"
              title="Agregar fotos"
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
