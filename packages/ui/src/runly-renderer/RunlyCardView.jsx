import { useState } from "react";
import { Eye, ImageIcon, FileText, Pencil, Trash2 } from "lucide-react";
import { initialsFromName } from "./runly-detail-hero.jsx";
import { Checkbox } from "../components/Checkbox.jsx";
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
    return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-11 w-11 shrink-0 rounded-md border border-[hsl(var(--border))] object-cover" />;
  }
  return (
    <div
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-sm font-semibold"
      style={{ backgroundColor: tint ? `${tint}26` : "hsl(var(--muted))", color: tint ?? "hsl(var(--muted-foreground))" }}
    >
      {title && title !== "—" ? initialsFromName(title) : "#"}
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
    <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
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
            className="shrink-0 bg-[hsl(var(--background))]/80"
          />
        ) : null;
        const menu = menuItems.length > 0 ? <ActionMenu items={menuItems} label="Acciones del registro" /> : null;

        return (
          <div
            key={id}
            {...rowOpenProps(onRowOpen, row, rowHref?.(row))}
            className={`surface-card group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] flex flex-col overflow-hidden rounded-md border transition-[border-color,background-color] duration-150 hover:bg-[hsl(var(--muted))]/20${
              isSelected
                ? " border-primary bg-primary/5"
                : " border-[hsl(var(--border))] hover:border-[hsl(var(--border))]/60"
            }`}
          >
            {image ? (
              <div className="relative border-b border-[hsl(var(--border))]/50">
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
                  <div className="flex aspect-4/3 w-full items-center justify-center bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]">
                    <ImageIcon className="h-8 w-8 opacity-40" aria-hidden="true" />
                  </div>
                )}
                {selectBox && <div className="absolute left-3 top-3">{selectBox}</div>}
                {statusPill && (
                  <div className="pointer-events-none absolute bottom-2 left-2 flex max-w-[70%] rounded-sm bg-[hsl(var(--card))]">{statusPill}</div>
                )}
                {photoCounter && (
                  <div className="pointer-events-none absolute bottom-2 right-2 rounded-sm bg-[hsl(var(--card))] px-1.5 py-0.5">{photoCounter}</div>
                )}
              </div>
            ) : effectiveColor ? (
              <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: effectiveColor }} />
            ) : null}

            <div className="flex flex-1 flex-col gap-2 p-3 sm:gap-3 sm:p-4">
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
                    className="block w-full truncate text-left text-[15px] font-semibold text-[hsl(var(--foreground))] hover:underline focus:outline-none focus-visible:underline"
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
        );
      })}
    </div>
  );
}
