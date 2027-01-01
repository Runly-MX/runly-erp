import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { useRuntimeFetch } from "../lib/module-runtime/RuntimeAdapters.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { Button } from "../components/Button.jsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../components/DropdownMenu.jsx";
import { buildExportRequest, fileNameFrom } from "./table-query.js";
import { joinUrl } from "./runly-table-helpers.jsx";

const FORMAT_LABELS = { xlsx: "Excel", pdf: "PDF", csv: "CSV" };

// "Exportar" of a TABLE blueprint with schema.export: { apiPath, formats }.
// The endpoint receives the list's own query, plus the ids of a selection.
export function RunlyExportMenu({ config, query, selectedIds, total, filtered = false, apiBaseUrl, token, companyId }) {
  const runtimeFetch = useRuntimeFetch();
  const [busy, setBusy] = useState(false);
  const formats = config.formats?.length ? config.formats : ["xlsx"];

  async function download(format, ids) {
    setBusy(true);
    try {
      const request = buildExportRequest({ url: joinUrl(apiBaseUrl, config.apiPath), format, query, ids });
      const response = await runtimeFetch(request.url, {
        method: request.method,
        body: request.body,
        headers: buildApiHeaders(token, companyId, ids ? { "Content-Type": "application/json" } : undefined),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "No se pudo exportar.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileNameFrom(response.headers.get("Content-Disposition"), `exportacion.${format}`);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error?.message ?? "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }

  const scopes = [
    { key: "filtered", label: `${filtered ? "Lo filtrado" : "Todo"} (${total})`, ids: null, disabled: total === 0 },
    ...(selectedIds.length
      ? [{ key: "selected", label: `Lo seleccionado (${selectedIds.length})`, ids: selectedIds, disabled: false }]
      : []),
  ];

  const single = formats.length === 1 && scopes.length === 1 ? scopes[0] : null;
  const trigger = (
    <Button
      variant="outline"
      size="sm"
      disabled={busy || single?.disabled}
      className="h-9 gap-1.5 rounded-(--button-radius-sm,var(--radius-md)) px-3 text-xs"
      {...(single ? { title: `Exportar ${single.label.toLowerCase()}`, onClick: () => download(formats[0], null) } : {})}
    >
      <Download className="h-3.5 w-3.5" />
      {busy ? "Exportando..." : "Exportar"}
    </Button>
  );
  // One possible export: no menu.
  if (single) return trigger;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {formats.flatMap((format) =>
          scopes.map((scope) => (
            <DropdownMenuItem key={`${format}-${scope.key}`} disabled={scope.disabled} onSelect={() => download(format, scope.ids)}>
              {formats.length > 1 ? `${FORMAT_LABELS[format] ?? format}: ` : ""}{scope.label}
            </DropdownMenuItem>
          )),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
