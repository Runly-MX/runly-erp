// Photos of a record: one fixed-height stage plus a thumbnail row. Presentational.
import { useRef } from "react";
import { ImageIcon, Plus, ZoomIn } from "lucide-react";
import { cn } from "../lib/utils.js";

const MAX_THUMBS = 5;
const TILE =
  "flex h-12 w-14 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-[hsl(var(--muted))] text-sm font-medium text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]";

export function RecordGallery({ title, files, index, mainUrl, thumbUrls, loading, onSelect, onOpen, onAddPhotos = null, onImageError = null, onSetCover = null, coverAction = "" }) {
  const thumbs = useRef([]);
  const total = files.length;
  const shown = files.slice(0, MAX_THUMBS);
  const alt = (position) => `Foto ${position + 1} de ${title || "este registro"}`;
  const onKeyDown = (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step || total < 2) return;
    event.preventDefault();
    const next = (Math.min(index, shown.length - 1) + step + shown.length) % shown.length;
    onSelect(next);
    thumbs.current[next]?.focus();
  };

  return (
    <div className="min-w-0 space-y-2">
      <div className="relative h-52 overflow-hidden rounded-md bg-[hsl(var(--muted))] @3xl:h-[276px]">
        {loading ? (
          <span className="absolute inset-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <button
            type="button"
            onClick={() => onOpen(index)}
            className="flex h-full w-full cursor-zoom-in items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]"
            aria-label={`Ampliar foto ${index + 1} de ${title || "este registro"}`}
          >
            {mainUrl ? (
              <img src={mainUrl} alt={alt(index)} onError={() => onImageError?.(files[index], "card")} className="h-full w-full object-contain" />
            ) : (
              <ZoomIn className="h-8 w-8 opacity-40" aria-hidden="true" />
            )}
          </button>
        )}
        {onSetCover && !loading ? (
          <button
            type="button"
            onClick={onSetCover}
            className="absolute bottom-2 left-2 rounded-sm bg-black/70 px-2.5 py-1 text-xs font-medium text-white transition-colors duration-150 hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white pointer-coarse:py-2.5 motion-reduce:transition-none"
          >
            {coverAction}
          </button>
        ) : null}
        {total > 1 ? (
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-sm bg-black/70 px-2 py-0.5 text-xs font-medium tabular-nums text-white">
            {index + 1} de {total}
          </span>
        ) : null}
      </div>
      {total > 1 || onAddPhotos ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Fotos" onKeyDown={onKeyDown}>
          {total > 1
            ? shown.map((file, position) => (
                <button
                  key={file.fileAssetId}
                  ref={(node) => { thumbs.current[position] = node; }}
                  type="button"
                  aria-pressed={position === index}
                  aria-label={alt(position)}
                  onClick={() => onSelect(position)}
                  className={cn(TILE, position === index && "ring-2 ring-(--brand-primary)")}
                >
                  {thumbUrls[file.fileAssetId] ? (
                    <img src={thumbUrls[file.fileAssetId]} alt="" onError={() => onImageError?.(file, "card")} className="h-full w-full object-cover" />
                  ) : (
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              ))
            : null}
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
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
