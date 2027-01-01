import { useState } from "react";
import { Eye, ImageIcon, FileText, Pencil, Trash2 } from "lucide-react";
import { initialsFromName } from "./runly-detail-hero.jsx";
import { Checkbox } from "../components/Checkbox.jsx";
import { Skeleton } from "../components/Skeleton.jsx";
import { RecordContextMenu } from "../components/RecordContextMenu.jsx";
import { ActionMenu } from "../components/ActionMenu.jsx";
import { ImageAssetCell } from "./ImageAssetCell.jsx";
import { rowOpenProps } from "./row-open.js";
import { RecordTitleLink } from "./RecordTitleLink.jsx";
import { StatusPill } from "../components/StatusPill.jsx";
import { AlertPills } from "../components/AlertPills.jsx";
import { joinFields, resolveAlerts, resolveRecordIcon, statusColor } from "./record-summary.js";
import { ColorValue } from "./ColorValue.jsx";
import { ImageUrlCell } from "./ImageUrlCell.jsx";
import { formatCellText, getByPath, pickCardColumns } from "./table-card-columns.js";

function CardAvatar({ url, title, tint }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-14 w-14 shrink-0 rounded-xl object-cover" />;
  }
  return (
    <div
      className="media-placeholder flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-base font-semibold"
      style={tint ? { background: `${tint}26`, color: tint } : undefined}
    >
      {title && title !== "—" ? initialsFromName(title) : "#"}
    </div>
  );
}

const CARD_GRID = "grid gap-3 grid-cols-2 sm:gap-5 sm:grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))]";

// Same shape as the cards it stands for; later ones fade out.
export function RunlyCardSkeleton({ cover = true, count = 8 }) {
  return (
    <div className={CARD_GRID} aria-busy="true" aria-label="Cargando">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="surface-card flex flex-col rounded-2xl p-1.5" style={{ opacity: Math.max(0.35, 1 - i * 0.09) }}>
          {cover ? <Skeleton className="aspect-4/3 w-full rounded-xl" /> : null}
          <div className="space-y-3 p-3">
            <div className="flex items-center gap-3">
              {cover ? null : <Skeleton className="h-14 w-14 shrink-0 rounded-xl" />}
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-2/5" />
              </div>
            </div>
            <div className="flex gap-1.5">
              <Skeleton className="h-5 w-20 rounded-md" />
              <Skeleton className="h-5 w-24 rounded-md" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// Grid of record cards. When the table has a photo column the card opens with
// a cover image; the title is the record's name (the link column), never the
// photo column's file id.
export function RunlyCardView({
  columns = [],
  allColumns = columns,
  alerts = null,
  card = null,
  rows = [],
  subtitleField = null,
  statusField = null,
  // "avatar": people/organizations — the photo is a round-cornered avatar
  // beside the title (initials without one) instead of a full-width cover.
  cardMedia = null,
  selectedIds = new Set(),
  onToggleSelect,
  getRowId,
  rowMenuItems = null,
  viewActionLabel = "Ver",
  editActionLabel = "Editar",
  deleteActionLabel = "Eliminar",
  accentColor = null,
  resolveItemColor = null,
  onView,
  onRowOpen = null,
  rowHref = null,
  onEdit,
  onDelete,
  token,
  apiBaseUrl,
  companyId,
}) {
  const { primary, subtitle, status, image: imageColumn, details, footerStart, footerEnd } =
    pickCardColumns(columns, subtitleField, statusField, { card, allColumns });
  const avatarMode = cardMedia === "avatar" && Boolean(imageColumn);
  const image = avatarMode ? null : imageColumn;

  return (
    <div className={CARD_GRID}>
      {rows.map((row, rowIndex) => {
        const id = getRowId ? getRowId(row, rowIndex) : (row?.id != null ? String(row.id) : `card-${rowIndex}`);
        const isSelected = selectedIds.has(id);
        const title = primary ? formatCellText(primary, row) : `Registro ${rowIndex + 1}`;
        const subtitleText = card?.subtitleFields?.length
          ? joinFields(row, card.subtitleFields) || "—"
          : subtitle ? formatCellText(subtitle, row) : "—";
        const statusText = status ? formatCellText(status, row) : "—";
        const effectiveColor = (resolveItemColor ? resolveItemColor(row) : null) || accentColor;
        const imageUrl = image?.type === "image" ? (getByPath(row, image.field) || null) : null;

        const imageCount = Number(row.image_count ?? 0);
        const docCount = Number(row.doc_count ?? 0);
        const otherCount = Math.max(0, docCount - imageCount);
        const statusPill = statusText !== "—" ? (
          <StatusPill label={statusText} color={statusColor(status, getByPath(row, status.field))} />
        ) : null;
        const photoCounter = imageCount > 0 ? (
          <span className="flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]" aria-label={`Fotos: ${imageCount}`} role="img">
            <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {imageCount}
          </span>
        ) : null;
        const startText = footerStart ? formatCellText(footerStart, row) : "—";
        const endText = footerEnd ? formatCellText(footerEnd, row) : "—";
        const showFooter = startText !== "—" || endText !== "—" || otherCount > 0 || (!image && photoCounter);

        const menuItems = rowMenuItems
          ? rowMenuItems(row)
          : [
              onView && { label: viewActionLabel, icon: Eye, onClick: () => onView(row) },
              onEdit && { label: editActionLabel, icon: Pencil, onClick: () => onEdit(row) },
              onDelete && { label: deleteActionLabel, icon: Trash2, variant: "destructive", onClick: () => onDelete(row) },
            ].filter(Boolean);

        const selectBox = onToggleSelect ? (
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onToggleSelect(id)}
            aria-label="Seleccionar"
            className={`h-5 w-5 shrink-0 bg-[hsl(var(--card))]/85 ${image && !isSelected && selectedIds.size === 0 ? "opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100" : ""}`}
          />
        ) : null;
        const menu = menuItems.length > 0 ? <ActionMenu items={menuItems} label="Acciones del registro" /> : null;

        return (
          <RecordContextMenu key={id} items={menuItems} title={title}>
          <div
            {...rowOpenProps(onRowOpen, row, rowHref?.(row))}
            data-selected={isSelected || undefined}
            className="surface-card surface-lift group flex flex-col rounded-2xl p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
          >
            {image ? (
              <div className="relative overflow-hidden rounded-xl">
                {image.type === "image-asset" ? (
                  <ImageAssetCell
                    variant="cover"
                    value={getByPath(row, image.field)}
                    row={row}
                    column={image}
                    icon={resolveRecordIcon(card?.icon, row)}
                    token={token}
                    apiBaseUrl={apiBaseUrl}
                    companyId={companyId}
                  />
                ) : imageUrl ? (
                  <ImageUrlCell src={imageUrl} alt={title} className="aspect-4/3 w-full object-cover" buttonClassName="w-full" />
                ) : (
                  <div className="media-placeholder flex aspect-4/3 w-full items-center justify-center">
                    <ImageIcon className="h-16 w-16 opacity-80" strokeWidth={1.1} aria-hidden="true" />
                  </div>
                )}
                {selectBox && <div className="absolute left-3 top-3">{selectBox}</div>}
                {statusPill && (
                  <div className="pointer-events-none absolute bottom-2 left-2 glass-chip-light flex max-w-[70%] rounded-full [&>span]:rounded-full [&>span]:bg-transparent! [&>span]:px-2.5 [&>span]:py-1">{statusPill}</div>
                )}
                {photoCounter && (
                  <div className="pointer-events-none glass-chip absolute bottom-2 right-2 rounded-full px-2 py-1 [&_span]:text-white">{photoCounter}</div>
                )}
              </div>
            ) : effectiveColor ? (
              <div className="mx-3 mt-2 h-1.5 w-10 shrink-0 rounded-full" style={{ backgroundColor: effectiveColor }} />
            ) : null}

            <div className="flex flex-1 flex-col gap-2 p-2.5 sm:gap-3 sm:p-3.5">
              <div className="flex items-start gap-2">
                {!image && selectBox && <div className="mt-0.5">{selectBox}</div>}
                {avatarMode && (
                  <CardAvatar
                    url={imageColumn.type === "image" ? (getByPath(row, imageColumn.field) || null) : null}
                    title={title}
                    tint={effectiveColor}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <RecordTitleLink
                    row={row}
                    href={rowHref?.(row)}
                    onView={onView}
                    className="block w-full truncate text-left text-base font-semibold tracking-tight text-[hsl(var(--foreground))] hover:underline focus:outline-none focus-visible:underline"
                    title={title}
                  >
                    {title}
                  </RecordTitleLink>
                  {subtitleText !== "—" && (
                    <p className="truncate text-xs text-[hsl(var(--muted-foreground))]" title={subtitleText}>{subtitleText}</p>
                  )}
                </div>
                {menu}
              </div>

              {!image && statusPill && <div className="flex">{statusPill}</div>}
              <AlertPills alerts={resolveAlerts(alerts, row)} max={2} />

              {details.some((col) => formatCellText(col, row) !== "—") && (
                <dl className="grid grid-cols-1 gap-x-3 gap-y-1.5 border-t sm:grid-cols-2 sm:gap-y-2 border-[hsl(var(--border))]/50 pt-3">
                  {details.map((col) => {
                    const text = formatCellText(col, row);
                    if (text === "—") return null;
                    return (
                      <div key={col.key} className="min-w-0">
                        <dt className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                          {col.label}
                        </dt>
                        <dd className="truncate text-xs text-[hsl(var(--foreground))]" title={text}>
                          {col.type === "color" ? <ColorValue value={getByPath(row, col.field)} /> : text}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}

              {showFooter && (
                <div className="mt-auto flex items-center justify-between gap-3 border-t border-[hsl(var(--border))]/50 pt-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                  <span className="min-w-0 truncate" title={startText !== "—" ? startText : undefined}>
                    {startText !== "—" ? startText : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    {!image && photoCounter}
                    {otherCount > 0 && (
                      <span className="flex items-center gap-1" aria-label={`Archivos: ${otherCount}`} role="img">
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {otherCount}
                      </span>
                    )}
                    {endText !== "—" && <span className="tabular-nums">{endText}</span>}
                  </span>
                </div>
              )}
            </div>
          </div>
          </RecordContextMenu>
        );
      })}
    </div>
  );
}
