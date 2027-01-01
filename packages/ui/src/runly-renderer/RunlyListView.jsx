import { Checkbox } from "../components/Checkbox.jsx";
import { Skeleton } from "../components/Skeleton.jsx";
import { RecordContextMenu } from "../components/RecordContextMenu.jsx";
import { ActionMenu } from "../components/ActionMenu.jsx";
import { resolveColorHex } from "./runly-form-utils.js";
import { lucideByName } from "./field-icons.js";
import { ImageAssetCell } from "./ImageAssetCell.jsx";
import { rowOpenProps } from "./row-open.js";
import { RecordTitleLink } from "./RecordTitleLink.jsx";
import { StatusPill } from "../components/StatusPill.jsx";
import { AlertPills } from "../components/AlertPills.jsx";
import { joinFields, resolveAlerts, resolveRecordIcon, statusColor } from "./record-summary.js";
import { ColorValue } from "./ColorValue.jsx";
import { formatCellText, getByPath, pickCardColumns } from "./table-card-columns.js";

export function RunlyListSkeleton() {
  return (
    <div className="rounded-xl glass-shell-flat overflow-clip">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={`sk-list-${i}`}
          style={{ opacity: 1 - i * 0.13 }}
          className="flex items-center gap-3 px-4 py-4 border-b border-[hsl(var(--border))] last:border-0"
        >
          <Skeleton className="h-4 w-4 rounded shrink-0" />
          <Skeleton className="h-12 w-12 rounded-lg shrink-0" />
          <div className="shrink-0 w-48 space-y-1.5">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-2 flex-1">
            {Array.from({ length: 4 }).map((__, j) => (
              <div key={j} className="space-y-1">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-3.5 w-24" />
              </div>
            ))}
          </div>
          <Skeleton className="h-7 w-7 rounded-md shrink-0" />
        </div>
      ))}
    </div>
  );
}

// Stacked rows: photo, title (the record's name) + subtitle + status, then a
// label/value grid of the remaining visible columns.
export function RunlyListView({
  columns,
  allColumns = columns,
  alerts = null,
  card = null,
  rows,
  subtitleField = null,
  statusField = null,
  selectedIds,
  onToggleSelect,
  getRowId,
  rowMenuItems,
  onView,
  onRowOpen = null,
  rowHref = null,
  accentColor = null,
  token,
  apiBaseUrl,
  companyId,
}) {
  const { primary, subtitle, status, color, image, details, footerStart, footerEnd } =
    pickCardColumns(columns, subtitleField, statusField, { card, allColumns });
  // Rows have no footer band: its fields follow the facts.
  const facts = [...details, footerStart, footerEnd].filter(Boolean);

  // Widths follow the list, not the screen: a folder panel or a sidebar may leave it narrow.
  return (
    <div className="@container rounded-xl glass-shell-flat overflow-clip">
      {rows.map((row, rowIndex) => {
        const id = getRowId(row, rowIndex);
        const isSelected = selectedIds.has(id);
        const title = primary ? formatCellText(primary, row) : `Registro ${rowIndex + 1}`;
        const subtitleText = card?.subtitleFields?.length
          ? joinFields(row, card.subtitleFields) || "—"
          : subtitle ? formatCellText(subtitle, row) : "—";
        const statusText = status ? formatCellText(status, row) : "—";
        const itemColor = color ? resolveColorHex(getByPath(row, color.field)) || null : null;
        const tint = itemColor ?? accentColor;
        const menuItems = rowMenuItems(row);

        let media;
        if (image?.type === "image-asset") {
          media = (
            <ImageAssetCell
              variant="avatar"
              value={getByPath(row, image.field)}
              row={row}
              column={image}
              icon={resolveRecordIcon(card?.icon, row)}
              token={token}
              apiBaseUrl={apiBaseUrl}
              companyId={companyId}
            />
          );
        } else if (image && getByPath(row, image.field)) {
          media = (
            <img
              src={getByPath(row, image.field)}
              alt={title}
              className="h-12 w-12 rounded-lg shrink-0 object-cover"
            />
          );
        } else {
          const iconName = resolveRecordIcon(card?.icon, row);
          const Icon = iconName ? lucideByName(iconName) : null;
          media = (
            <div
              className="media-placeholder h-12 w-12 rounded-lg flex items-center justify-center shrink-0"
              style={tint ? { background: `${tint}26`, color: tint } : undefined}
            >
              {Icon ? <Icon className="h-5 w-5" aria-hidden="true" /> : <span
                className="text-base font-semibold"
              >
                {title !== "—" ? title.charAt(0).toUpperCase() : "#"}
              </span>}
            </div>
          );
        }

        return (
          <RecordContextMenu key={id} items={menuItems} title={title}>
          <div
            {...rowOpenProps(onRowOpen, row, rowHref?.(row))}
            className={`flex items-center gap-3 px-4 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))] border-b border-[hsl(var(--border))] last:border-0 hover:bg-[color-mix(in_srgb,var(--brand-primary)_6%,transparent)] transition-colors${isSelected ? " bg-[color-mix(in_srgb,var(--brand-primary)_10%,transparent)]" : ""}`}
          >
            <Checkbox
              checked={isSelected}
              onCheckedChange={() => onToggleSelect(id)}
              aria-label="Seleccionar"
              className="shrink-0"
            />
            {media}

            <div className="min-w-0 flex-1 space-y-1.5 @xl:w-48 @xl:flex-none @4xl:flex @4xl:w-[28rem] @4xl:items-center @4xl:gap-4 @4xl:space-y-0">
              <div className="min-w-0 @4xl:w-52 @4xl:shrink-0">
              <RecordTitleLink
                row={row}
                href={rowHref?.(row)}
                onView={onView}
                className="block w-full truncate text-left text-[15px] font-semibold tracking-tight text-[hsl(var(--foreground))] hover:underline focus:outline-none focus-visible:underline"
                title={title}
              >
                {title}
              </RecordTitleLink>
              {subtitleText !== "—" && (
                <p className="truncate text-xs text-[hsl(var(--muted-foreground))]" title={subtitleText}>{subtitleText}</p>
              )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
              {statusText !== "—" && (
                <StatusPill label={statusText} color={statusColor(status, getByPath(row, status.field))} />
              )}
              <AlertPills alerts={resolveAlerts(alerts, row)} />
              </div>
            </div>

            {facts.length > 0 && (
              <div className="hidden min-w-0 flex-1 gap-x-4 gap-y-1.5 @xl:grid @xl:grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]">
                {facts.map((col) => {
                  const text = formatCellText(col, row);
                  if (text === "—") return null;
                  return (
                    <div key={col.key} className="min-w-0">
                      <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                        {col.label}
                      </p>
                      <p className="truncate text-xs text-[hsl(var(--foreground))]" title={text}>
                        {col.type === "color" ? <ColorValue value={getByPath(row, col.field)} /> : text}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Phones hide the facts; the card footer (date, amount) still matters there. */}
            {footerStart || footerEnd ? (
              <div className="shrink-0 text-right text-xs tabular-nums @xl:hidden">
                {[footerEnd, footerStart].filter(Boolean).map((col, i) => {
                  const text = formatCellText(col, row);
                  return text === "—" ? null : (
                    <p key={col.key} className={i === 0 && footerEnd ? "text-sm font-semibold" : "text-[hsl(var(--muted-foreground))]"}>{text}</p>
                  );
                })}
              </div>
            ) : null}

            {menuItems.length > 0 && (
              <div className="ml-auto">
                <ActionMenu items={menuItems} label="Acciones del registro" />
              </div>
            )}
          </div>
          </RecordContextMenu>
        );
      })}
    </div>
  );
}
