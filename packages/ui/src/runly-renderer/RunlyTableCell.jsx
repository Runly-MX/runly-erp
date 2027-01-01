// One data cell of RunlyTable: how each column type renders.
import { TableCell } from "../components/Table.jsx";
import { StatusPill } from "../components/StatusPill.jsx";
import { AlertPills } from "../components/AlertPills.jsx";
import { formatTableDate } from "../lib/utils.js";
import { stripMarkdown } from "./renderer-adapters.js";
import { joinFields, resolveAlerts, resolveRecordIcon, statusColor } from "./record-summary.js";
import { RecordTitleLink } from "./RecordTitleLink.jsx";
import { ImageAssetCell } from "./ImageAssetCell.jsx";
import { ImageUrlCell } from "./ImageUrlCell.jsx";
import { UserAvatarCell } from "./UserAvatarCell.jsx";
import {
  ColorCell,
  getByPath,
  hasUnresolvedPathToken,
  renderValue,
  formatTableCurrency,
  replacePathTokens,
} from "./runly-table-helpers.jsx";

export function RunlyTableCell({
  col,
  row,
  componentRegistry,
  token,
  apiBaseUrl,
  companyId,
  onView,
  rowHref,
  alerts,
  cardIcon = null,
  resized,
}) {
  const value = getByPath(row, col.field);
  const colHref = col.hrefTemplate ? replacePathTokens(col.hrefTemplate, row) : null;
  const hasColumnHref = Boolean(colHref) && !hasUnresolvedPathToken(colHref);
  const linkClass = "text-left font-semibold hover:underline focus:outline-none focus-visible:underline";
  let cellContent;
  if (col.component && componentRegistry) {
    const Comp = componentRegistry.resolve(col.component);
    cellContent = Comp ? (
      <Comp
        {...{
          [col.field]: value,
          value,
          row,
          token,
          apiBaseUrl,
        }}
      />
    ) : (
      renderValue(value)
    );
  } else if (col.type === "alerts") {
    cellContent = <AlertPills alerts={resolveAlerts(alerts, row)} />;
  } else if (col.type === "color") {
    cellContent = <ColorCell value={value} />;
  } else if (hasColumnHref && !col.component) {
    cellContent = (
      <a href={colHref} className={linkClass}>
        {renderValue(value)}
      </a>
    );
  } else if (col.isLink && onView && !col.component) {
    cellContent = (
      <RecordTitleLink row={row} href={rowHref?.(row)} onView={onView} className={`${linkClass} block max-w-full truncate`}>
        {renderValue(value)}
      </RecordTitleLink>
    );
  } else if (col.type === "select" && col.options) {
    const str = String(value ?? "");
    const opt = col.options.find((o) => String(o?.value ?? o) === str);
    cellContent = str ? (
      <StatusPill label={String(opt?.label ?? opt ?? str)} color={statusColor(col, value)} />
    ) : renderValue(value);
  } else if (col.type === "image" && (col.avatarUserField || col.avatarSignedUrlPath || col.avatarLabelField)) {
    cellContent = (
      <UserAvatarCell
        value={value}
        row={row}
        column={col}
        token={token}
        apiBaseUrl={apiBaseUrl}
        companyId={companyId}
      />
    );
  } else if (col.type === "image") {
    cellContent = value ? (
      <ImageUrlCell src={value} />
    ) : (
      <span className="text-xs text-[hsl(var(--muted-foreground))]">—</span>
    );
  } else if (col.type === "image-asset") {
    cellContent = (
      <ImageAssetCell
        value={value}
        row={row}
        token={token}
        apiBaseUrl={apiBaseUrl}
        companyId={companyId}
        column={col}
        icon={resolveRecordIcon(cardIcon, row)}
      />
    );
  } else if (col.type === "markdown") {
    cellContent = stripMarkdown(value);
  } else if (col.type === "date") {
    cellContent = formatTableDate(value, false);
  } else if (col.type === "datetime") {
    cellContent = formatTableDate(value, true);
  } else if (col.type === "currency" || col.type === "decimal") {
    cellContent = formatTableCurrency(value, row.currency);
  } else {
    cellContent = renderValue(value);
  }
  const truncateCell = !col.component && !["color", "image", "image-asset", "alerts"].includes(col.type);
  const second = col.subtitleFields ? joinFields(row, col.subtitleFields) : "";
  return (
    <TableCell className={truncateCell && !resized ? (col.isLink ? "min-w-48 max-w-96" : "max-w-50") : undefined}>
      {truncateCell ? (
        <div className="truncate" title={typeof cellContent === "string" ? cellContent : undefined}>
          {cellContent}
        </div>
      ) : (
        cellContent
      )}
      {second ? (
        <p className="truncate text-xs text-[hsl(var(--muted-foreground))]" title={second}>{second}</p>
      ) : null}
    </TableCell>
  );
}
