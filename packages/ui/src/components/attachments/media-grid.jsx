// Photo tiles of AttachmentsPanel: "…" and right-click menu per tile, drag to
// reorder (mouse, or long press on touch). The menu moves are the keyboard path.
import { useState } from "react";
import { DndContext, closestCenter } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileImage, GripVertical, Loader2, MoreHorizontal, Move, Play, Star } from "lucide-react";
import { Skeleton } from "../Skeleton.jsx";
import { PhotoContextMenu, PhotoDropdown, photoEntries } from "./PhotoMenu.jsx";
import { DND_ACCESSIBILITY, PhotoDragOverlay, SORT_TRANSITION, usePhotoSensors } from "./photo-dnd.jsx";
import { AssociatedCard, isImageItem, isMediaItem } from "./file-cards.jsx";

const CHIP = "glass-chip flex h-8 w-8 items-center justify-center rounded-full";
const REVEAL = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100";

function ImageGridTile({ item, previewUrl, loading, onOpen, draggable, coverPill, menu, header, removing, onThumbError }) {
  const isVideo = String(item.mimeType ?? "").startsWith("video/");
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !draggable,
    transition: SORT_TRANSITION,
  });
  // The dragged tile stays mounted (the touch sensor needs it) but only shows its slot.
  const hidden = isDragging ? "opacity-0!" : "";
  return (
    <PhotoContextMenu entries={menu} header={header}>
      <div
        ref={setNodeRef}
        style={{ transform: CSS.Translate.toString(transform), transition }}
        className={`group relative aspect-square overflow-hidden rounded-xl motion-reduce:transition-none! ${
          isDragging
            ? "border-2 border-dashed border-[var(--brand-primary)]/50 bg-[var(--brand-primary)]/10"
            : "bg-[hsl(var(--muted)/0.4)] active:scale-[0.98] motion-reduce:active:scale-100"
        }`}
      >
        <button
          type="button"
          {...(draggable ? listeners : {})}
          onClick={() => onOpen(item)}
          title={item.fileName ?? undefined}
          aria-label={`Abrir ${item.fileName ?? "imagen"}`}
          className={`absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))] ${draggable ? "cursor-grab touch-manipulation select-none [-webkit-touch-callout:none]" : ""} ${hidden}`}
        >
          {loading ? (
            <Skeleton className="absolute inset-0 h-full w-full" />
          ) : previewUrl && !isVideo ? (
            <img
              src={previewUrl}
              alt={item.fileName}
              loading="lazy"
              decoding="async"
              // A native image drag would look like a file drop to the window overlay.
              draggable={false}
              onError={() => onThumbError(item)}
              className="h-full w-full object-cover transition-[scale] duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center">
              {isVideo ? (
                <span className="glass-chip flex h-11 w-11 items-center justify-center rounded-full">
                  <Play className="h-5 w-5 fill-current" aria-hidden="true" />
                </span>
              ) : (
                <FileImage className="h-8 w-8 text-[hsl(var(--muted-foreground))]" />
              )}
            </span>
          )}
          {removing ? (
            <span className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" />
            </span>
          ) : null}
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-black/5 dark:ring-white/10" />
        </button>

        {draggable ? (
          <span className={`${CHIP} ${REVEAL} pointer-events-none absolute left-2 top-2 ${hidden}`} aria-hidden="true">
            <GripVertical className="h-4 w-4" />
          </span>
        ) : null}

        {coverPill ? (
          <span className={`glass-chip pointer-events-none absolute bottom-2 left-2 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${hidden}`}>
            <Star className="h-3 w-3 fill-current" aria-hidden="true" />
            {coverPill}
          </span>
        ) : null}

        <PhotoDropdown entries={menu} header={header}>
          <button
            type="button"
            aria-label={`Opciones de ${item.fileName ?? "imagen"}`}
            className={`${CHIP} ${REVEAL} ${hidden} absolute right-2 top-2 z-10 data-[state=open]:opacity-100 after:absolute after:content-[''] pointer-coarse:after:-inset-1.5`}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </PhotoDropdown>
      </div>
    </PhotoContextMenu>
  );
}

function MediaGrid({ images, large, thumbUrlsByAssetId, onOpen, onRemove, removingId, canRemove, canReorder, coverEnabled, canSetCover, coverTextsValue, onSetCover, onMove, onThumbError }) {
  const sensors = usePhotoSensors();
  const [activeId, setActiveId] = useState(null);
  const movable = images.filter((item) => !item.linked && item.associationId);
  const indexOf = (id) => movable.findIndex((item) => item.id === id);
  const urlOf = (item) => (item?.fileAssetId ? (thumbUrlsByAssetId[item.fileAssetId] ?? null) : null);
  const active = images.find((item) => item.id === activeId);

  const menuFor = (item) =>
    photoEntries({
      onOpen: () => onOpen(item),
      coverLabel: coverTextsValue?.action,
      onSetCover: canSetCover && !item.linked && !item.isCover && isImageItem(item) ? () => onSetCover(item) : null,
      index: indexOf(item.id),
      count: movable.length,
      onMove: canReorder ? (to) => onMove(item, to) : null,
      onRemove: canRemove(item) ? () => onRemove(item) : null,
    });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={DND_ACCESSIBILITY}
      onDragStart={({ active: dragged }) => setActiveId(dragged.id)}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ active: dragged, over }) => {
        setActiveId(null);
        const item = movable.find((entry) => entry.id === dragged.id);
        const to = over ? indexOf(over.id) : -1;
        if (item && to >= 0) onMove(item, to);
      }}
    >
      <SortableContext items={images.map((item) => item.id)} strategy={rectSortingStrategy}>
        <div className={large ? "grid grid-cols-[repeat(auto-fill,minmax(min(168px,calc(50%-6px)),1fr))] gap-3" : "grid grid-cols-[repeat(auto-fill,minmax(min(96px,calc(50%-4px)),1fr))] gap-2"}>
          {images.map((item, position) => (
            <ImageGridTile
              key={item.id}
              item={item}
              previewUrl={urlOf(item)}
              onThumbError={onThumbError}
              loading={!String(item.mimeType ?? "").startsWith("video/") && Boolean(item.fileAssetId) && !(item.fileAssetId in thumbUrlsByAssetId)}
              onOpen={onOpen}
              draggable={canReorder && !item.linked && movable.length > 1}
              coverPill={coverEnabled && item.isCover ? coverTextsValue.pill : null}
              menu={menuFor(item)}
              header={{
                name: item.fileName ?? "imagen",
                thumbUrl: urlOf(item),
                position: position + 1,
                total: images.length,
                coverText: coverEnabled && item.isCover ? coverTextsValue.pill : null,
              }}
              removing={removingId === item.id}
            />
          ))}
        </div>
      </SortableContext>
      <PhotoDragOverlay src={active ? urlOf(active) : undefined} className="rounded-xl" />
    </DndContext>
  );
}

export function AssociatedFilesList({
  items,
  localView,
  thumbUrlsByAssetId,
  onOpen,
  onDownload,
  onRemove,
  openingId,
  downloadingId,
  removingId,
  canWrite,
  canRemoveItem,
  ...gridProps
}) {
  const card = (item, previewUrl) => (
    <AssociatedCard
      key={item.id}
      item={item}
      previewUrl={previewUrl}
      onOpen={onOpen}
      onDownload={onDownload}
      onRemove={onRemove}
      opening={openingId === item.id}
      downloading={downloadingId === item.id}
      removing={removingId === item.id}
      canWrite={canWrite && canRemoveItem(item)}
    />
  );

  if (localView !== "grid") {
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">Archivos asociados</p>
        <div className="space-y-1.5">
          {items.map((item) => card(item, item.fileAssetId ? (thumbUrlsByAssetId[item.fileAssetId] ?? null) : null))}
        </div>
      </div>
    );
  }

  const images = items.filter(isMediaItem);
  const others = items.filter((item) => !isMediaItem(item));
  return (
    <div className="space-y-3">
      {images.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            <p className="font-semibold">
              Fotos y videos <span className="ml-1 font-normal tabular-nums">{images.length}</span>
            </p>
            {gridProps.canReorder && images.filter((item) => !item.linked && item.associationId).length > 1 ? (
              <p className="flex items-center gap-1">
                <Move className="h-3 w-3" aria-hidden="true" />
                Arrastra para ordenar
              </p>
            ) : null}
          </div>
          <MediaGrid
            {...gridProps}
            images={images}
            thumbUrlsByAssetId={thumbUrlsByAssetId}
            onOpen={onOpen}
            onRemove={onRemove}
            removingId={removingId}
            canRemove={(item) => canWrite && canRemoveItem(item)}
          />
        </div>
      )}
      {others.length > 0 && (
        <div>
          {images.length > 0 && (
            <p className="mb-2 text-xs font-semibold text-[hsl(var(--muted-foreground))]">Documentos ({others.length})</p>
          )}
          <div className="space-y-0.5">{others.map((item) => card(item, null))}</div>
        </div>
      )}
    </div>
  );
}
