// Photo tiles of AttachmentsPanel: one "…" menu per tile and drag to reorder
// (mouse, or long press on touch). The menu moves are the keyboard path.
import { useState } from "react";
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileImage, Loader2, MoreHorizontal, Video } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../DropdownMenu.jsx";
import { AssociatedCard, isImageItem, isMediaItem } from "./file-cards.jsx";

const SILENT = { onDragStart() {}, onDragOver() {}, onDragEnd() {}, onDragCancel() {} };

function ImageGridTile({ item, previewUrl, loading, onOpen, draggable, coverPill, menu, removing }) {
  const [imgErr, setImgErr] = useState(false);
  const isVideo = String(item.mimeType ?? "").startsWith("video/");
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !draggable,
    transition: { duration: 150, easing: "ease" },
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`group relative aspect-square overflow-hidden rounded-md bg-[hsl(var(--muted)/0.4)] motion-reduce:transition-none! ${isDragging ? "z-10 scale-105 shadow-lg" : ""}`}
    >
      <button
        type="button"
        {...(draggable ? listeners : {})}
        onClick={() => onOpen(item)}
        onContextMenu={draggable ? (event) => event.preventDefault() : undefined}
        title={item.fileName ?? undefined}
        aria-label={`Abrir ${item.fileName ?? "imagen"}`}
        className={`absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))] ${draggable ? "touch-manipulation select-none [-webkit-touch-callout:none]" : ""}`}
      >
        {loading || removing ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-[hsl(var(--muted-foreground))]" />
          </div>
        ) : null}
        {isVideo ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Video className="h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          </div>
        ) : previewUrl && !imgErr ? (
          <img
            src={previewUrl}
            alt={item.fileName}
            loading="lazy"
            decoding="async"
            // A native image drag would look like a file drop to the window overlay.
            draggable={false}
            onError={() => setImgErr(true)}
            className="h-full w-full object-cover transition-opacity group-hover:opacity-90"
          />
        ) : !loading ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <FileImage className="h-8 w-8 text-[hsl(var(--muted-foreground))]" />
          </div>
        ) : null}
      </button>

      {coverPill ? (
        <span className="pointer-events-none absolute bottom-1 left-1 rounded-sm bg-[var(--brand-primary)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
          {coverPill}
        </span>
      ) : null}

      {menu.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Opciones de ${item.fileName ?? "imagen"}`}
              className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-white opacity-0 after:absolute after:content-[''] focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100 pointer-coarse:after:-inset-2"
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {menu.map((entry) => (
              <DropdownMenuItem
                key={entry.label}
                onSelect={entry.onSelect}
                className={entry.destructive ? "text-red-600 focus:text-red-600" : undefined}
              >
                {entry.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

// Outside the grid a lifted tile stretches the page, which then auto-scrolls without end.
function keepInGrid({ transform, draggingNodeRect: tile, containerNodeRect: grid }) {
  if (!tile || !grid) return transform;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  return {
    ...transform,
    x: clamp(transform.x, grid.left - tile.left, grid.right - tile.right),
    y: clamp(transform.y, grid.top - tile.top, grid.bottom - tile.bottom),
  };
}

function MediaGrid({ images, large, thumbUrlsByAssetId, onOpen, onRemove, removingId, canRemove, canReorder, coverEnabled, canSetCover, coverTextsValue, onSetCover, onMove }) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  const movable = images.filter((item) => !item.linked && item.associationId);
  const indexOf = (id) => movable.findIndex((item) => item.id === id);

  const menuFor = (item) => {
    const index = indexOf(item.id);
    const entries = [];
    if (canSetCover && !item.linked && !item.isCover && isImageItem(item)) {
      entries.push({ label: coverTextsValue.action, onSelect: () => onSetCover(item) });
    }
    if (canReorder && index >= 0) {
      if (index > 0) entries.push({ label: "Mover antes", onSelect: () => onMove(item, index - 1) });
      if (index < movable.length - 1) entries.push({ label: "Mover después", onSelect: () => onMove(item, index + 1) });
      if (index > 0) entries.push({ label: "Mover al inicio", onSelect: () => onMove(item, 0) });
    }
    if (canRemove(item)) entries.push({ label: "Quitar", destructive: true, onSelect: () => onRemove(item) });
    return entries;
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[keepInGrid]}
      // The panel announces moves itself, in Spanish.
      accessibility={{ announcements: SILENT, screenReaderInstructions: { draggable: "" } }}
      onDragEnd={({ active, over }) => {
        const item = movable.find((entry) => entry.id === active.id);
        const to = over ? indexOf(over.id) : -1;
        if (item && to >= 0) onMove(item, to);
      }}
    >
      <SortableContext items={images.map((item) => item.id)} strategy={rectSortingStrategy}>
        <div className={large ? "grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2" : "grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-1.5"}>
          {images.map((item) => (
            <ImageGridTile
              key={item.id}
              item={item}
              previewUrl={item.fileAssetId ? (thumbUrlsByAssetId[item.fileAssetId] ?? null) : null}
              loading={!String(item.mimeType ?? "").startsWith("video/") && Boolean(item.fileAssetId) && !(item.fileAssetId in thumbUrlsByAssetId)}
              onOpen={onOpen}
              draggable={canReorder && !item.linked && movable.length > 1}
              coverPill={coverEnabled && item.isCover ? coverTextsValue.pill : null}
              menu={menuFor(item)}
              removing={removingId === item.id}
            />
          ))}
        </div>
      </SortableContext>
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
          <p className="mb-2 text-xs font-semibold text-[hsl(var(--muted-foreground))]">Multimedia ({images.length})</p>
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
