import { useEffect, useMemo, useState } from "react";
import { PanelLeftClose } from "lucide-react";
import { useRuntimeAdapters, useRuntimeFetch } from "../lib/module-runtime/RuntimeAdapters.jsx";
import { Button } from "../components/Button.jsx";
import { SearchInput } from "../components/SearchInput.jsx";
import { Skeleton } from "../components/Skeleton.jsx";
import { StatusPill } from "../components/StatusPill.jsx";
import { AlertPills } from "../components/AlertPills.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { cn } from "../lib/utils.js";
import { ImageAssetCell } from "./ImageAssetCell.jsx";
import { lucideByName } from "./field-icons.js";
import { isNewTabClick } from "./row-open.js";
import { buildListRow, neighbourIndex } from "./record-split.js";
import { getByPath, isBlank, joinUrl, normalizeColumns } from "./runly-table-helpers.jsx";
import { loadTableViewState, saveTableViewState } from "./table-view-state.js";

const PAGE_SIZE = 50;

function Thumb({ model, row, token, apiBaseUrl, companyId }) {
  const { image, icon, title } = model;
  if (image?.type === "image-asset") {
    return (
      <ImageAssetCell variant="avatar" value={getByPath(row, image.field)} row={row} column={image} icon={icon}
        token={token} apiBaseUrl={apiBaseUrl} companyId={companyId} />
    );
  }
  const src = image ? getByPath(row, image.field) : null;
  if (src) return <img src={src} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />;
  const Icon = icon ? lucideByName(icon) : null;
  return (
    <span className="media-placeholder flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-base font-semibold">
      {Icon ? <Icon className="h-5 w-5" aria-hidden="true" /> : title.charAt(0).toUpperCase()}
    </span>
  );
}

// The records of a TABLE blueprint beside the open one. It shares RunlyTable's
// saved search / filters / sort (table-view-state.js).
export function RecordListPane({
  blueprint,
  token,
  companyId = null,
  apiBaseUrl,
  activeId = null,
  recordHref,
  onSelect,
  onHide,
  refreshSignal = 0,
  className,
}) {
  const runtimeFetch = useRuntimeFetch();
  const adapters = useRuntimeAdapters();
  const schema = blueprint?.schema ?? {};
  const apiPath = String(schema.apiPath ?? "").trim();
  const tableKey = blueprint?.key ?? apiPath;
  const viewScope = tableKey && !adapters?.sessionId ? `${companyId ?? ""}::${tableKey}` : null;
  const columns = useMemo(() => normalizeColumns(schema), [schema]);
  const [saved] = useState(() => loadTableViewState(viewScope) ?? {});
  const [searchInput, setSearchInput] = useState(saved.search ?? "");
  const [query, setQuery] = useState({ search: saved.search ?? "", page: 1 });
  const [result, setResult] = useState({ rows: [], total: 0, loading: true, error: "" });

  useEffect(() => {
    if (searchInput === query.search) return undefined;
    const timer = setTimeout(() => {
      setQuery({ search: searchInput, page: 1 });
      saveTableViewState(viewScope, { ...loadTableViewState(viewScope), search: searchInput, page: 1 });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, query.search, viewScope]);

  useEffect(() => {
    if (!apiPath) return undefined;
    const controller = new AbortController();
    const fetchPage = async (page) => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (!isBlank(query.search)) params.set("search", query.search.trim());
      for (const [key, value] of Object.entries(saved.filters ?? schema.defaultFilters ?? {})) {
        if (!isBlank(value)) params.set(key, String(value).trim());
      }
      if (saved.sortBy) {
        params.set("sortBy", saved.sortBy);
        params.set("sortDir", saved.sortDir === "desc" ? "desc" : "asc");
      }
      const response = await runtimeFetch(`${joinUrl(apiBaseUrl, apiPath)}?${params}`, {
        headers: buildApiHeaders(token, companyId),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("No se pudo cargar la lista.");
      return response.json();
    };
    setResult((prev) => ({ ...prev, loading: true, error: "" }));
    (async () => {
      try {
        // Reloads every page already shown, so a refresh never shortens the list.
        const payloads = await Promise.all(Array.from({ length: query.page }, (_, i) => fetchPage(i + 1)));
        const rows = payloads.flatMap((p) => (Array.isArray(p?.data) ? p.data : []));
        if (!controller.signal.aborted) {
          setResult({ rows, total: Number(payloads[0]?.pagination?.total) || rows.length, loading: false, error: "" });
        }
      } catch {
        if (!controller.signal.aborted) setResult((prev) => ({ ...prev, loading: false, error: "No se pudo cargar la lista." }));
      }
    })();
    return () => controller.abort();
  }, [runtimeFetch, apiBaseUrl, apiPath, token, companyId, query, saved, schema.defaultFilters, refreshSignal]);

  const handleKeyDown = (event) => {
    const links = [...event.currentTarget.querySelectorAll("[data-record-link]")];
    const next = neighbourIndex(links.indexOf(event.target), event.key, links.length);
    if (next === null) return;
    event.preventDefault();
    links[next].focus();
  };

  const { rows, total, loading, error } = result;

  return (
    <aside
      aria-label="Lista de registros"
      onKeyDown={handleKeyDown}
      className={cn("surface-card sticky top-3 mt-3 flex w-[21rem] shrink-0 flex-col overflow-hidden rounded-2xl", className)}
      style={{ height: "calc(100dvh - var(--topbar-height, 0px) - var(--sat, 0px) - var(--shell-footer-height, 0px) - 2.25rem)" }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-[hsl(var(--border))]/70 p-2.5">
        <SearchInput value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
          placeholder={schema.searchPlaceholder ?? "Buscar..."} className="min-w-0 flex-1" />
        <Button variant="ghost" size="icon-sm" onClick={onHide} aria-label="Ocultar lista" title="Ocultar lista">
          <PanelLeftClose className="h-4 w-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? <p role="alert" className="p-3 text-sm text-red-600">{error}</p> : null}
        {!loading && !error && rows.length === 0 ? (
          <p className="p-3 text-sm text-[hsl(var(--muted-foreground))]">Sin resultados.</p>
        ) : null}
        <ul className="space-y-0.5 p-2">
          {rows.map((row) => {
            const model = buildListRow(row, columns, schema);
            if (model.id === null) return null;
            const current = String(model.id) === String(activeId);
            return (
              <li key={model.id} className={cn(
                "relative flex items-center gap-3 rounded-lg p-2.5 transition-colors duration-150",
                current ? "bg-[color-mix(in_srgb,var(--brand-primary)_15%,transparent)]" : "hover:bg-[hsl(var(--foreground))]/5",
              )}>
                <div className="pointer-events-none" inert>
                  <Thumb model={model} row={row} token={token} apiBaseUrl={apiBaseUrl} companyId={companyId} />
                </div>
                <div className="min-w-0 flex-1">
                  <a
                    data-record-link=""
                    href={recordHref(model.id)}
                    aria-current={current ? "true" : undefined}
                    title={model.title}
                    onClick={(event) => {
                      if (isNewTabClick(event) || event.shiftKey) return;
                      event.preventDefault();
                      if (!current) onSelect(model.id);
                    }}
                    className="block truncate text-[15px] font-semibold tracking-tight after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[hsl(var(--ring))]"
                  >
                    {model.title}
                  </a>
                  {model.subtitle ? <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{model.subtitle}</p> : null}
                  {model.statusLabel || model.alert ? (
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
                      {model.statusLabel ? <StatusPill label={model.statusLabel} color={model.statusColor} /> : null}
                      {model.alert ? <AlertPills alerts={[model.alert]} /> : null}
                      {model.moreAlerts ? <span className="text-xs text-[hsl(var(--muted-foreground))]">+{model.moreAlerts}</span> : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        {loading ? (
          <div className="space-y-0.5 p-2" aria-hidden="true">
            {Array.from({ length: rows.length ? 2 : 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 p-2.5" style={{ opacity: 1 - i * 0.11 }}>
                <Skeleton className="h-12 w-12 shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3.5 w-2/5" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length < total ? (
          <div className="p-2">
            <Button variant="ghost" size="sm" className="w-full" onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>
              Cargar más
            </Button>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
