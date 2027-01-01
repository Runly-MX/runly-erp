import { useState } from "react";
import {
  Download,
  Eye,
  File,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { needsDisplayCopy } from "@runly/core/browser";
import { OfficeAttachmentAction } from "../OfficeAttachmentAction.jsx";
import { resolveAttachmentFileType } from "../../hooks/useAttachmentsController.js";

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatBytes(sizeBytes) {
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

// HEIC/HEIF/TIFF count as images (shown through their display copy) even when stored as application/octet-stream.
export const isImageItem = (item) => String(item?.mimeType ?? "").startsWith("image/") || needsDisplayCopy(item);
export const isMediaItem = (item) => isImageItem(item) || String(item?.mimeType ?? "").startsWith("video/");

const FILE_TYPE_STYLES = {
  image: {
    icon: FileImage,
    iconClass:
      "bg-sky-500/10 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300",
    labelClass:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300",
  },
  pdf: {
    icon: FileType2,
    iconClass:
      "bg-rose-500/10 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300",
    labelClass:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300",
  },
  word: {
    icon: FileText,
    iconClass:
      "bg-blue-500/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300",
    labelClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-300",
  },
  spreadsheet: {
    icon: FileSpreadsheet,
    iconClass:
      "bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
    labelClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300",
  },
  text: {
    icon: FileText,
    iconClass:
      "bg-amber-500/10 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300",
    labelClass:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300",
  },
  archive: {
    icon: FileArchive,
    iconClass:
      "bg-fuchsia-500/10 text-fuchsia-600 dark:bg-fuchsia-500/20 dark:text-fuchsia-300",
    labelClass:
      "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700 dark:border-fuchsia-500/40 dark:bg-fuchsia-500/10 dark:text-fuchsia-300",
  },
  file: {
    icon: File,
    iconClass:
      "bg-slate-500/10 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300",
    labelClass:
      "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-500/40 dark:bg-slate-500/10 dark:text-slate-300",
  },
};

const ACTIVE_STATUS = new Set(["uploading", "attaching"]);

function getTypeStyle(item) {
  const typeInfo = resolveAttachmentFileType({
    mimeType: item?.mimeType,
    fileName: item?.fileName,
  });
  return {
    ...typeInfo,
    ...(FILE_TYPE_STYLES[typeInfo.kind] ?? FILE_TYPE_STYLES.file),
  };
}

function FileTypeBadge({ typeStyle }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-semibold leading-4 ${typeStyle.labelClass}`}
      aria-label={`Tipo: ${typeStyle.label}`}
    >
      {typeStyle.label}
    </span>
  );
}

function FileVisual({ item, typeStyle }) {
  if (typeStyle.kind === "image" && item?.previewUrl) {
    return (
      <img
        src={item.previewUrl}
        alt={item.fileName ?? "Archivo"}
        loading="lazy"
        decoding="async"
        className="h-9 w-9 shrink-0 rounded-lg border border-[hsl(var(--border))] object-cover"
      />
    );
  }
  const Icon = typeStyle.icon;
  return (
    <span
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${typeStyle.iconClass}`}
      aria-hidden="true"
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

function IconAction({
  label,
  onClick,
  disabled,
  destructive = false,
  children,
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={[
        "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
        "disabled:pointer-events-none disabled:opacity-40",
        destructive
          ? "text-[hsl(var(--muted-foreground))] hover:bg-rose-500/10 hover:text-rose-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
          : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

export function PendingCard({ item, hasRecord, onOpen, onRetry, onRemove, busy }) {
  const typeStyle = getTypeStyle(item);
  const isActive = ACTIVE_STATUS.has(item.status);
  const isError = item.status === "error";
  const canOpen = Boolean(item?.file);
  const sizeText = item?.sizeBytes != null ? formatBytes(item.sizeBytes) : null;

  return (
    <article className="group flex items-center gap-2.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-2 transition-colors hover:bg-[hsl(var(--muted))]/30">
      <FileVisual item={item} typeStyle={typeStyle} />

      <div className="min-w-0 flex-1">
        <p
          className="truncate text-sm font-medium text-[hsl(var(--foreground))]"
          title={item.fileName}
        >
          {item.fileName ?? "Archivo"}
        </p>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <FileTypeBadge typeStyle={typeStyle} />
          {sizeText && (
            <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
              {sizeText}
            </span>
          )}
          {isActive && (
            <Loader2 className="h-3 w-3 animate-spin text-[hsl(var(--muted-foreground))]" />
          )}
          {isError && (
            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-1.5 py-px text-[10px] font-semibold leading-4 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-400">
              Error
            </span>
          )}
        </div>
        {item.error && (
          <p
            className="mt-0.5 truncate text-[11px] text-rose-500 dark:text-rose-400"
            title={item.error}
          >
            {item.error}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:focus-within:opacity-100 sm:group-hover:opacity-100">
        {canOpen && (
          <IconAction
            label="Vista previa"
            onClick={() => onOpen(item)}
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </IconAction>
        )}
        {isError && hasRecord && (
          <IconAction label="Reintentar" onClick={() => onRetry(item.id)}>
            <RotateCcw className="h-3.5 w-3.5" />
          </IconAction>
        )}
        <IconAction
          label="Quitar"
          onClick={() => onRemove(item.id)}
          disabled={busy}
          destructive
        >
          <X className="h-3.5 w-3.5" />
        </IconAction>
      </div>
    </article>
  );
}


export function AssociatedCard({
  item,
  previewUrl = null,
  onOpen,
  onDownload,
  onRemove,
  opening,
  downloading,
  removing,
  canWrite,
}) {
  const typeStyle = getTypeStyle(item);
  const sizeText = item?.sizeBytes != null ? formatBytes(item.sizeBytes) : null;
  const dateText = item?.createdAt ? formatDate(item.createdAt) : null;
  const metaText = [sizeText, dateText].filter(Boolean).join(" · ");

  return (
    <article className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-[hsl(var(--muted))]">
      {previewUrl ? (
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
          title="Abrir vista previa"
          aria-label={`Abrir vista previa de ${item.fileName ?? "archivo"}`}
        >
          <FileVisual item={{ ...item, previewUrl }} typeStyle={typeStyle} />
        </button>
      ) : (
        <FileVisual item={item} typeStyle={typeStyle} />
      )}

      <div className="min-w-0 flex-1">
        <p
          className="truncate text-xs font-medium text-[hsl(var(--foreground))]"
          title={item.fileName}
        >
          {item.fileName ?? "Archivo"}
        </p>
        {metaText && (
          <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
            {metaText}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:focus-within:opacity-100 sm:group-hover:opacity-100">
        <IconAction
          label="Vista previa"
          onClick={() => onOpen(item)}
          disabled={opening}
        >
          {opening ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </IconAction>
        <IconAction
          label="Descargar"
          onClick={() => onDownload(item)}
          disabled={downloading}
        >
          {downloading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </IconAction>
        <OfficeAttachmentAction file={item} />
        {canWrite && (
          <IconAction
            label="Quitar"
            onClick={() => onRemove(item)}
            disabled={removing}
            destructive
          >
            {removing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
          </IconAction>
        )}
      </div>
    </article>
  );
}
