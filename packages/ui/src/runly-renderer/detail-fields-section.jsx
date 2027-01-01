// Label/value rows of one "fields" section of RunlyDetail.
import { Checkbox } from "../components/Checkbox.jsx";
import { CopyOnDoubleClick } from "../components/CopyOnDoubleClick.jsx";
import { FileAssetValue } from "../components/FileAssetField.jsx";
import { FilterByValueButton } from "../components/FilterByValueButton.jsx";
import { MarkdownViewer } from "../components/MarkdownViewer.jsx";
import { CostsSummaryPanel } from "./CostsSummaryPanel.jsx";
import { DocumentLinkValue } from "./detail-document-link.jsx";
import { renderValue } from "./detail-values.jsx";

export function DetailFieldsSection({
  section,
  fields,
  data,
  apiBaseUrl,
  token,
  companyId,
  copyOnDoubleClick,
  selectMode,
  selectedFields,
  onToggleField,
  onFilterByValue,
  fieldActions,
}) {
  const muted = "text-[hsl(var(--muted-foreground))]";
  return (
    <div className="@container space-y-4">
      <dl className="grid grid-cols-1 gap-x-6 @2xl:grid-cols-2">
        {fields.map((field) => {
          const value = data[field.name];
          const isMarkdown = field.type === "markdown";
          const strValue = value != null && value !== "" ? String(value) : null;
          const filterValue = field.filterBy ? data[field.filterBy.valueField ?? field.name] : null;
          const canFilter = Boolean(onFilterByValue) && strValue != null && filterValue != null && filterValue !== "";
          const action = fieldActions?.[field.name];
          return (
            <div
              key={field.name}
              className={
                isMarkdown
                  ? "col-span-full min-w-0 py-1.5 text-sm"
                  : // A value that does not fit beside its label goes below it, unbroken.
                    "flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-sm"
              }
            >
              <dt className={`${muted}${isMarkdown ? "" : " w-[38%] min-w-[110px]"}`}>
                {selectMode ? (
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={selectedFields.has(field.name)}
                      onCheckedChange={() => onToggleField(field.name)}
                      aria-label={`Seleccionar ${field.label}`}
                    />
                    {field.label}
                  </label>
                ) : (
                  field.label
                )}
              </dt>
              <dd className={`font-medium text-[hsl(var(--foreground))] ${isMarkdown ? "min-w-0" : "min-w-fit flex-1"}${canFilter || action ? " flex items-center gap-1 [&_button]:-my-1" : ""}`}>
                {strValue == null && field.emptyLabel && field.type !== "document-link" ? (
                  <span className={`font-normal ${muted}`}>{field.emptyLabel}</span>
                ) : isMarkdown ? (
                  strValue ? <MarkdownViewer value={strValue} /> : <span className={muted}>—</span>
                ) : field.type === "external-link" && value ? (
                  // Record of another module (relation-targets): label + link to its own detail.
                  data[field.urlField] ? (
                    <a href={data[field.urlField]} className="text-(--brand-primary) hover:underline">{String(value)}</a>
                  ) : (
                    <span>{String(value)}</span>
                  )
                ) : field.type === "document-link" ? (
                  <DocumentLinkValue value={value} emptyLabel={field.emptyLabel} />
                ) : field.type === "file-asset" ? (
                  <FileAssetValue
                    value={value}
                    accept={field.accept ?? "any"}
                    signedUrlPath={field.signedUrlPath}
                    apiBaseUrl={apiBaseUrl}
                    token={token}
                    companyId={companyId}
                  />
                ) : copyOnDoubleClick ? (
                  <CopyOnDoubleClick>{renderValue(field, value, data)}</CopyOnDoubleClick>
                ) : (
                  renderValue(field, value, data)
                )}
                {action ? (typeof action === "function" ? action(data) : action) : null}
                {canFilter ? (
                  <FilterByValueButton
                    label={field.label}
                    value={strValue}
                    onClick={(event) =>
                      onFilterByValue(
                        {
                          param: field.filterBy.param,
                          value: String(filterValue),
                          label: field.label,
                          displayValue: strValue,
                          field: field.name,
                        },
                        event,
                      )
                    }
                  />
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
      {section.fields.includes("labor_cost") &&
      section.fields.includes("parts_cost") &&
      section.fields.includes("total_cost") ? (
        <CostsSummaryPanel
          laborCost={data.labor_cost ?? 0}
          partsCost={data.parts_cost ?? 0}
          totalCost={data.total_cost ?? 0}
        />
      ) : null}
    </div>
  );
}
