// A RunlyTable with a folder tree beside it, declared by schema.folders:
// { param, apiPath, title?, allLabel?, noneOption?, idField?, labelField?, parentField?, countField? }
import { useCallback, useEffect, useRef, useState } from "react";
import { FolderOpen, FolderTree, PanelLeft, PanelLeftClose, X } from "lucide-react";
import { Button } from "../components/Button.jsx";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../components/Sheet.jsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/Tooltip.jsx";
import { FolderTreeDock } from "../components/folder-tree/FolderTreeDock.jsx";
import { FolderTreePanel } from "../components/folder-tree/FolderTreePanel.jsx";
import { useFolderTreeDock } from "../hooks/useFolderTreeDock.js";
import { folderPathLabel } from "../lib/folder-tree.js";
import { useRuntimeFetch } from "../lib/module-runtime/RuntimeAdapters.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { joinUrl } from "./runly-table-helpers.jsx";

export function RunlyFolderTable({ Table, externalFilters = null, onContextChange = null, ...props }) {
  const { blueprint, token, companyId = null, apiBaseUrl, refreshSignal = 0 } = props;
  const config = blueprint.schema.folders;
  const {
    param, apiPath, title = "Carpetas", allLabel = "Todas", noneOption = null,
    idField = "id", labelField = "name", parentField = "parentId", countField = null,
  } = config;
  const runtimeFetch = useRuntimeFetch();
  const dock = useFolderTreeDock(`runly.folderTree.${blueprint.key ?? blueprint.schema.apiPath}`);

  // null while loading; [] when there are none or they could not be loaded.
  const [items, setItems] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    runtimeFetch(joinUrl(apiBaseUrl, apiPath), { headers: buildApiHeaders(token, companyId), signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        setItems((Array.isArray(payload?.data) ? payload.data : []).map((row) => ({
          id: String(row[idField]),
          name: String(row[labelField] ?? ""),
          parentId: row[parentField] ? String(row[parentField]) : null,
          count: countField ? Number(row[countField] ?? 0) : undefined,
        })));
      })
      .catch(() => { if (!controller.signal.aborted) setItems([]); });
    return () => controller.abort();
  }, [runtimeFetch, apiBaseUrl, apiPath, token, companyId, refreshSignal, idField, labelField, parentField, countField]);

  // The table resolves the starting folder (deep link, URL or saved view) and reports it;
  // until then it is unknown. Later reports only count when the table itself changed it.
  const [folder, setFolder] = useState(null);
  const fromTable = useRef(null);
  const hostContextChange = useRef(onContextChange);
  useEffect(() => { hostContextChange.current = onContextChange; });
  const handleContextChange = useCallback((context) => {
    const next = String(context.filters?.[param] ?? "");
    if (next !== fromTable.current) {
      fromTable.current = next;
      setFolder(next);
    }
    hostContextChange.current?.(context);
  }, [param]);

  const show = Boolean(items?.length);
  const value = folder ?? "";
  const panel = {
    items: items ?? [], value, title, allLabel, noneOption,
    onSelect: setFolder,
  };
  const toggleLabel = `${dock.active ? "Ocultar" : "Mostrar"} ${title.toLowerCase()}`;

  return (
    <>
      <div ref={dock.containerRef} className="flex items-start">
        {show && dock.isDesktop ? <FolderTreeDock dock={dock} {...panel} /> : null}
        <div className="min-w-0 flex-1 space-y-2">
          {value && items ? (
            <p className="flex items-center gap-1.5 text-sm text-[hsl(var(--muted-foreground))]">
              <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {value === noneOption?.value ? noneOption.label : folderPathLabel(items, value) || "Carpeta no disponible"}
              </span>
              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0 rounded-md" aria-label="Ver todo" title="Ver todo" onClick={() => setFolder("")}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </p>
          ) : null}
          <Table
            {...props}
            externalFilters={{ ...externalFilters, [param]: folder ?? undefined }}
            onContextChange={handleContextChange}
            toolbarStart={show ? (
              <TooltipProvider delayDuration={200}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button type="button" variant={dock.active ? "secondary" : "ghost"} size="icon" className="h-9 w-9 rounded-md" aria-label={toggleLabel} aria-pressed={dock.active} onClick={dock.toggle}>
                      {dock.active ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeft className="h-4 w-4" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{toggleLabel}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : null}
          />
        </div>
      </div>
      {show && !dock.isDesktop ? (
        <Sheet open={dock.sheetOpen} onOpenChange={dock.setSheetOpen}>
          <SheetContent side="left" className="flex w-full flex-col sm:max-w-sm">
            <SheetHeader className="shrink-0">
              <SheetTitle className="flex items-center gap-2"><FolderTree className="h-5 w-5" />{title}</SheetTitle>
              <SheetDescription>Elige una opción para filtrar la lista.</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <FolderTreePanel {...panel} touch onSelect={(next) => { setFolder(next); dock.setSheetOpen(false); }} />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  );
}
