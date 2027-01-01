import { useRuntimeFetch, useRuntimeAdapters } from '../lib/module-runtime/RuntimeAdapters.jsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SearchX } from "lucide-react";
import { lucideByName } from "./field-icons.js";
import { Alert, AlertDescription, AlertTitle } from "../components/Alert.jsx";
import { Checkbox } from "../components/Checkbox.jsx";
import { Skeleton } from "../components/Skeleton.jsx";
import { ActionMenu } from "../components/ActionMenu.jsx";
import { EmptyState } from "../components/EmptyState.jsx";
import { ErrorState } from "../components/ErrorState.jsx";
import { getStoredViewMode } from "../components/ViewModeSwitch.jsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/Table.jsx";
import { RunlyCardView } from "./RunlyCardView.jsx";
import { RunlyFolderTable } from "./RunlyFolderTable.jsx";
import { RunlyListSkeleton, RunlyListView } from "./RunlyListView.jsx";
import { RunlyTableToolbar } from "./RunlyTableToolbar.jsx";
import { BulkActionBar } from "./BulkActionBar.jsx";
import { ColumnConfigPanel } from "./ColumnConfigPanel.jsx";
import { ColumnHeaderMenu } from "./ColumnHeaderMenu.jsx";
import { TablePaginationFooter } from "./TablePaginationFooter.jsx";
import { useColumnConfig } from "./useColumnConfig.js";
import { useColumnResize } from "../hooks/useColumnResize.js";
import { ColumnResizeHandle } from "../components/ColumnResizeHandle.jsx";
import {
  normalizeToFilterMenuSpecs,
  normalizeSpanishLabel,
} from "./renderer-adapters.js";
import { resolveColorHex } from "./runly-form-utils.js";
import { rowOpenProps } from "./row-open.js";
import { RunlyTableCell } from "./RunlyTableCell.jsx";
import { loadTableViewState, readUrlView, resolveInitialView, saveTableViewState, writeUrlView } from "./table-view-state.js";
import { buildRowMenuItems } from "./table-row-actions.js";
import { buildListParams, withParams } from "./table-query.js";
import { readCounts, resolveCounters } from "./table-counters.js";
import { RunlyStatusCounters } from "./RunlyStatusCounters.jsx";
import { RunlyExportMenu } from "./RunlyExportMenu.jsx";
import { clearAllPatch, isFilterActive } from "../components/filter-menu-helpers.js";
import { toggleWithRange } from "./selection-range.js";

// Rows before the first load: the selection effect skips it so a restored selection survives until real rows arrive.
const INITIAL_ROWS = [];

import { buildApiHeaders } from "../lib/apiHeaders.js";
import { ALL_ROWS_LIMIT, PAGE_SIZE_ALL, SERVER_MAX_PAGE_SIZE, isAllPageSize } from "../lib/page-size.js";
import {
  DEFAULT_PAGE_SIZE,
  getByPath,
  getRowId,
  isBlank,
  joinUrl,
  normalizeColumns,
  normalizeFilters,
  readPagination,
  withUniqueRowKeys,
} from "./runly-table-helpers.jsx";

// schema.folders puts a folder tree beside the table (RunlyFolderTable.jsx).
export function RunlyTable(props) {
  return props.blueprint?.schema?.folders
    ? <RunlyFolderTable {...props} Table={RunlyTableView} />
    : <RunlyTableView {...props} />;
}

function RunlyTableView({
  // Extra toolbar control placed before the other actions.
  toolbarStart = null,
  blueprint,
  token,
  companyId = null,
  apiBaseUrl,
  componentRegistry = null,
  accentColor = null,
  onCreate,
  // Create action shown only inside the empty state (for screens that keep
  // their own header button and hide the toolbar one).
  onEmptyCreate,
  onView,
  // Optional: double click / Enter on a row or card opens the record, and the
  // row menu gets "Ver detalle". Off by default.
  onRowOpen = null,
  // (row) => URL of the record: enables Ctrl/Cmd + click / middle click in a new tab.
  rowHref = null,
  onEdit,
  onDelete,
  // Row menu text for onDelete; screens whose delete only deactivates pass "Desactivar".
  deleteLabel = "Eliminar",
  onToggleEnabled = null,
  canDeleteRow = null,
  refreshSignal = 0,
  bulkActions = [],
  // Host-provided per-row menu items (declarative module actions): (row) => [{ label, icon, onClick, disabled, variant, title }]
  extraRowActions = null,
  onExportExcel = null,
  onExport = null,
  onContextChange = null,
  // Filter values to start with, e.g. from a deep link (?categoryId=...).
  initialFilters = null,
  // Filter values a parent screen drives after mount (e.g. a folder tree); merged
  // into the table filters whenever their content changes.
  externalFilters = null,
  // Search text to start with, e.g. from a deep link (?search=...).
  initialSearch = "",
}) {
  const runtimeFetch = useRuntimeFetch();
  const adapters = useRuntimeAdapters();
  const schema = blueprint?.schema ?? {};
  const apiPath =
    typeof schema.apiPath === "string" ? schema.apiPath.trim() : "";
  const tableKey = blueprint?.key ?? apiPath;
  const blueprintColumns = useMemo(() => normalizeColumns(schema), [schema]);
  const filters = useMemo(() => normalizeFilters(schema), [schema]);
  const filterBarFilters = useMemo(
    () => normalizeToFilterMenuSpecs(filters),
    [filters],
  );
  const searchable = schema.searchable !== false && blueprintColumns.length > 0;
  const counters = useMemo(() => resolveCounters(schema, blueprintColumns), [schema, blueprintColumns]);
  // schema.urlFilters: declared filters and search are read from and written to the URL.
  const urlSync = schema.urlFilters === true && !adapters?.sessionId;
  const defaultPageSize = Number.isFinite(
    Number(schema?.pagination?.defaultPageSize),
  )
    ? Math.max(1, Number(schema.pagination.defaultPageSize))
    : DEFAULT_PAGE_SIZE;

  const resize = useColumnResize(tableKey);
  const colConfig = useColumnConfig({
    columns: blueprintColumns,
    savedPreference: null,
    defaultPageSize,
  });
  const {
    allColumns,
    visibleColumns,
    hiddenCount,
    reorderColumns,
    moveColumn,
    toggleColumn,
    pageSize,
    setPageSize,
    resetToDefaults,
    setFromConfig,
    toConfig,
  } = colConfig;

  // Async callbacks read the latest committed configuration.
  const toConfigRef = useRef(toConfig);
  useLayoutEffect(() => { toConfigRef.current = toConfig; }, [toConfig]);

  const sortableColumns = useMemo(
    () => visibleColumns.filter((c) => c.sortable),
    [visibleColumns],
  );

  const [columnPanelOpen, setColumnPanelOpen] = useState(false);

  // ── Preference load ────────────────────────────────────────────────────────
  const preferenceScopeRef = useRef("");
  const preferenceScope = `${adapters?.sessionId ?? ""}::${apiBaseUrl ?? ""}::${companyId ?? ""}::${token ?? ""}::${tableKey ?? ""}`;
  useEffect(() => {
    if (!tableKey || (!token && !adapters) || !apiBaseUrl) return;
    if (preferenceScopeRef.current === preferenceScope) return;
    preferenceScopeRef.current = preferenceScope;
    let cancelled = false;
    const prefUrl = `${apiBaseUrl.replace(/\/+$/, "")}/profile/me/table-preferences/${encodeURIComponent(tableKey)}`;
    runtimeFetch(prefUrl, { headers: buildApiHeaders(token, companyId) })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        if (json?.data) {
          setFromConfig(json.data);
          return;
        }
        resetToDefaults();
      })
      .catch(() => {
        if (cancelled) return;
        resetToDefaults();
      });
    return () => {
      cancelled = true;
    };
  }, [
    adapters,
    runtimeFetch,
    apiBaseUrl,
    tableKey,
    token,
    setFromConfig,
    resetToDefaults,
    preferenceScope,
    companyId,
  ]);

  // ── Preference save (debounced 800ms) ─────────────────────────────────────
  const saveTimerRef = useRef(null);
  const pendingSaveRef = useRef(false);

  const schedulePreferenceSave = useCallback(() => {
    if (!tableKey || (!token && !adapters) || !apiBaseUrl) return;
    if (preferenceScopeRef.current !== preferenceScope) return;
    pendingSaveRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (!pendingSaveRef.current) return;
      pendingSaveRef.current = false;
      const config = toConfigRef.current();
      const prefUrl = `${apiBaseUrl.replace(/\/+$/, "")}/profile/me/table-preferences/${encodeURIComponent(tableKey)}`;
      runtimeFetch(prefUrl, {
        method: "PUT",
        headers: buildApiHeaders(token, companyId, { "Content-Type": "application/json" }),
        body: JSON.stringify(config),
      }).catch(() => {});
    }, 800);
  }, [adapters, runtimeFetch, apiBaseUrl, tableKey, token, preferenceScope, companyId]);

  const handleReorderColumns = useCallback(
    (activeKey, overKey) => {
      reorderColumns(activeKey, overKey);
      schedulePreferenceSave();
    },
    [reorderColumns, schedulePreferenceSave],
  );

  const handleToggleColumn = useCallback(
    (key) => {
      toggleColumn(key);
      schedulePreferenceSave();
    },
    [toggleColumn, schedulePreferenceSave],
  );

  const handleResetToDefaults = useCallback(async () => {
    resetToDefaults();
    if (tableKey && (token || adapters) && apiBaseUrl) {
      const prefUrl = `${apiBaseUrl.replace(/\/+$/, "")}/profile/me/table-preferences/${encodeURIComponent(tableKey)}`;
      runtimeFetch(prefUrl, {
        method: "DELETE",
        headers: buildApiHeaders(token, companyId),
      }).catch(() => {});
    }
  }, [adapters, runtimeFetch, resetToDefaults, apiBaseUrl, tableKey, token, companyId]);

  const handlePageSizeChange = useCallback(
    (size) => {
      setPageSize(size);
      setPage(1);
      schedulePreferenceSave();
    },
    [setPageSize, schedulePreferenceSave],
  );

  // The list's last page / search / filters / sort are restored on mount; a deep
  // link (initialFilters / initialSearch) wins over them.
  const viewScope = tableKey && !adapters?.sessionId ? `${companyId ?? ""}::${tableKey}` : null;
  // schema.defaultFilters: the view a list opens on when nothing is remembered. With it,
  // any non-null initialFilters is a deep link (an all-blank one means "everything").
  const defaultFilters = schema.defaultFilters ?? null;
  const hasDeepLink = Boolean(initialSearch) || Object.values(initialFilters ?? {}).some(Boolean)
    || Boolean(defaultFilters && initialFilters);
  const [{ view: restored, fromUrl }] = useState(() => resolveInitialView(
    loadTableViewState(viewScope),
    urlSync ? readUrlView(window.location.search, filterBarFilters) : null,
    filterBarFilters,
  ));
  // A deep link starts from a clean search and filters: leftovers would hide the rows it points to.
  const restoredQuery = hasDeepLink ? null : restored;
  const [page, setPage] = useState(() => (!hasDeepLink && Number(restored?.page) > 1 ? Number(restored.page) : 1));
  // `searchInput` follows the keystrokes; `search` (what the API receives) trails by 300ms.
  const [searchInput, setSearchInput] = useState(initialSearch || restoredQuery?.search || "");
  const [search, setSearch] = useState(initialSearch || restoredQuery?.search || "");
  useEffect(() => {
    if (searchInput === search) return undefined;
    const timer = setTimeout(() => {
      setPage(1);
      setSearch(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, search]);
  // Restore only filters the user can see and clear: a saved deep-link filter
  // (e.g. ?serialNumber=) whose control is gone would silently narrow the list.
  const [filterValues, setFilterValues] = useState(() => {
    const known = { ...clearAllPatch(filterBarFilters), ...(counters ? { [counters.param]: "" } : {}), ...(defaultFilters ?? {}), ...(externalFilters ?? {}) };
    const kept = restoredQuery?.filters
      ? Object.fromEntries(Object.entries(restoredQuery.filters).filter(([key]) => key in known))
      : defaultFilters;
    return { ...(kept ?? {}), ...(initialFilters ?? {}) };
  });
  const filterValuesRef = useRef(filterValues);
  filterValuesRef.current = filterValues;
  // A filter tied to a column (`column: <field>`) shows only while that column is visible, or while it is set.
  const menuFilters = useMemo(() => {
    const visibleKeys = new Set(visibleColumns.map((c) => c.key));
    return filterBarFilters.filter((f) => !f.column || visibleKeys.has(f.column) || isFilterActive(f, filterValues));
  }, [filterBarFilters, visibleColumns, filterValues]);
  const externalFiltersKey = externalFilters ? JSON.stringify(externalFilters) : "";
  // The last applied content, so a repeated run (StrictMode) is not a change.
  const externalFiltersSeenRef = useRef(null);
  useEffect(() => {
    if (!externalFiltersKey || externalFiltersSeenRef.current === externalFiltersKey) return;
    // First run: a restored view keeps its own values; the parent re-syncs from onContextChange.
    const firstRun = externalFiltersSeenRef.current === null;
    externalFiltersSeenRef.current = externalFiltersKey;
    if (firstRun && restored) return;
    const incoming = JSON.parse(externalFiltersKey);
    const changed = Object.entries(incoming).some(
      ([k, v]) => (filterValuesRef.current[k] ?? "") !== (v ?? ""),
    );
    if (!changed) return;
    setFilterValues((current) => ({ ...current, ...incoming }));
    setPage(1);
  }, [externalFiltersKey, restored]);
  const [sortBy, setSortBy] = useState(restored?.sortBy ?? "");
  const [sortDir, setSortDir] = useState(restored?.sortDir === "desc" ? "desc" : "asc");
  const [rows, setRows] = useState(INITIAL_ROWS);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: defaultPageSize,
    total: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  // Counts of the last list response: undefined until it arrives, null when it has none.
  const [listCounts, setListCounts] = useState(undefined);
  const storageKey = adapters?.sessionId ? null : `runly.renderer.${apiPath.replace(/\//g, ".")}`;
  const [view, setView] = useState(() =>
    // A table needs sideways scrolling on a phone; the stacked list does not.
    getStoredViewMode(storageKey, schema.defaultViewMode ?? (window.matchMedia?.("(max-width: 639px)").matches ? "cards" : "table")),
  );
  // A reload keeps the selection: it is restored once, for the rows of the first load.
  const pendingSelectionRef = useRef(Array.isArray(restored?.selectedIds) ? restored.selectedIds : null);
  const [selectedIds, setSelectedIds] = useState(() => new Set(pendingSelectionRef.current ?? []));
  // A view opened from the URL does not overwrite the saved one until the person
  // changes something: undefined = URL visit not recorded yet, null = saving.
  const visitRef = useRef(fromUrl ? undefined : null);
  const viewStateRef = useRef(null);
  useEffect(() => {
    const state = { page, search, filters: filterValues, sortBy, sortDir, selectedIds: [...selectedIds] };
    viewStateRef.current = state;
    if (visitRef.current !== null) {
      const json = JSON.stringify(state);
      if (visitRef.current === undefined) visitRef.current = json;
      if (json === visitRef.current) return;
      visitRef.current = null;
    }
    saveTableViewState(viewScope, state);
  }, [viewScope, page, search, filterValues, sortBy, sortDir, selectedIds]);
  // Using the list (opening a record) keeps the visit, so Volver returns to it.
  const keepView = () => {
    if (visitRef.current === null) return;
    visitRef.current = null;
    saveTableViewState(viewScope, viewStateRef.current);
  };
  useEffect(() => {
    if (!urlSync) return;
    const { pathname, search: current, hash } = window.location;
    const next = writeUrlView(current, filterBarFilters, filterValues, search);
    if (next !== current) window.history.replaceState(window.history.state, "", `${pathname}${next}${hash}`);
  }, [urlSync, filterBarFilters, filterValues, search]);

  const selectedRows = useMemo(
    () => rows.filter((row, i) => selectedIds.has(getRowId(row, i))),
    [rows, selectedIds],
  );

  useEffect(() => {
    onContextChange?.({ selectedIds: [...selectedIds], search, filters: filterValues, total: pagination.total });
  }, [onContextChange, selectedIds, search, filterValues, pagination.total]);

  useEffect(() => {
    if (!apiPath) return;
    const controller = new AbortController();
    const run = async () => {
      setLoading(true);
      setError("");
      try {
        // "Todos": the API caps a page, so walk the pages until every row is loaded.
        const showAll = isAllPageSize(pageSize);
        const requestSize = showAll ? SERVER_MAX_PAGE_SIZE : pageSize;
        const fetchPage = async (pageNumber) => {
          const params = buildListParams({ search: searchable ? search : "", filters: filterValues, sortBy, sortDir });
          params.set("page", String(pageNumber));
          params.set("pageSize", String(requestSize));
          const endpoint = withParams(joinUrl(apiBaseUrl, apiPath), params);
          const response = await runtimeFetch(endpoint, {
            method: "GET",
            headers: buildApiHeaders(token, companyId),
            signal: controller.signal,
          });
          if (!response.ok) {
            const body = await response.text();
            throw new Error(body || "No se pudo cargar la información.");
          }
          return response.json();
        };
        const payload = await fetchPage(showAll ? 1 : page);
        if (controller.signal.aborted) return;
        const nextRowsRaw = Array.isArray(payload?.data) ? payload.data : [];
        if (showAll) {
          const total = Number(payload?.pagination?.total) || nextRowsRaw.length;
          for (let next = 2; nextRowsRaw.length < Math.min(total, ALL_ROWS_LIMIT); next++) {
            const more = await fetchPage(next);
            if (controller.signal.aborted) return;
            const chunk = Array.isArray(more?.data) ? more.data : [];
            if (!chunk.length) break;
            nextRowsRaw.push(...chunk);
          }
        }
        const nextRows = withUniqueRowKeys(nextRowsRaw);
        const nextPagination = readPagination(
          payload,
          page,
          pageSize,
          nextRows.length,
        );
        if (showAll) nextPagination.pageSize = PAGE_SIZE_ALL;
        setRows(nextRows);
        setPagination(nextPagination);
        setListCounts(readCounts(payload));
      } catch (err) {
        if (controller.signal.aborted) return;
        setRows([]);
        setListCounts((prev) => prev ?? null);
        setPagination((prev) => ({ ...prev, total: 0 }));
        setError(
          err instanceof Error
            ? err.message
            : "No se pudo cargar la información.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [
    runtimeFetch,
    apiBaseUrl,
    apiPath,
    filterValues,
    page,
    pageSize,
    reloadTick,
    refreshSignal,
    search,
    searchable,
    sortBy,
    sortDir,
    token,
    companyId,
  ]);

  useEffect(() => {
    if (rows === INITIAL_ROWS) return;
    const pending = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    const loadedIds = new Set(rows.map((row, i) => getRowId(row, i)));
    setSelectedIds(new Set((pending ?? []).filter((id) => loadedIds.has(id))));
    anchorRef.current = null;
  }, [rows]);

  // The default view is not "filtered": its empty state is the list's own.
  const filtersActiveCount = Object.entries(filterValues).filter(([key, value]) => value && value !== defaultFilters?.[key]).length;

  if (!apiPath) {
    return (
      <Alert variant="warning">
        <AlertTitle>Vista sin configuración</AlertTitle>
        <AlertDescription>
          Esta vista no tiene <code>schema.apiPath</code>. No se puede cargar la
          información.
        </AlertDescription>
      </Alert>
    );
  }

  const rowActions = Array.isArray(schema.rowActions) ? schema.rowActions : [];

  const openRow = onView ?? onRowOpen;
  // Double click / Enter opens the record by default; onRowOpen only overrides it.
  const rowOpenHandler = onRowOpen ?? onView;
  const rowMenuItems = (row) => [
    ...buildRowMenuItems(row, { rowActions, openRow, onRowOpen, onEdit, onToggleEnabled, onDelete, deleteLabel, canDeleteRow }),
    ...(extraRowActions?.(row) ?? []),
  ];

  const handleSortChange = ({ sortBy: nextField, sortDir: nextDir }) => {
    setPage(1);
    setSortBy(nextField);
    setSortDir(nextDir);
  };

  // Shift state of the click that is toggling a checkbox: a capture listener sees it before the checkbox
  // handler runs, so the table, list and card views all get range selection without extra props.
  const shiftHeldRef = useRef(false);
  const anchorRef = useRef(null);
  useEffect(() => {
    const remember = (event) => { shiftHeldRef.current = event.shiftKey; };
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, []);

  const handleToggleRow = (id) => {
    const ids = rows.map((row, i) => getRowId(row, i));
    const shift = shiftHeldRef.current;
    shiftHeldRef.current = false;
    setSelectedIds((prev) => toggleWithRange({ selected: prev, ids, id, anchorId: anchorRef.current, shift }));
    anchorRef.current = id;
  };

  const handleToggleAll = () => {
    if (selectedIds.size === rows.length && rows.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((row, i) => getRowId(row, i))));
    }
  };

  // Error / empty placeholder shared by every view (null when there are rows).
  const renderStatusView = () => {
    if (error) {
      return (
        <ErrorState
          description={error}
          onRetry={() => setReloadTick((c) => c + 1)}
        />
      );
    }
    if (rows.length === 0) {
      if (search.trim()) {
        return (
          <EmptyState
            icon={SearchX}
            title="Sin resultados"
            description={`No encontramos registros para «${search.trim()}». Prueba con otra búsqueda.`}
            action={{ label: "Limpiar búsqueda", onClick: () => { setSearchInput(""); setSearch(""); } }}
          />
        );
      }
      if (filtersActiveCount > 0) {
        return (
          <EmptyState
            icon={SearchX}
            title="Sin resultados"
            description="Ningún registro coincide con los filtros."
            action={{ label: "Limpiar filtros", onClick: () => { setPage(1); setFilterValues({}); } }}
          />
        );
      }
      const empty = schema?.emptyState ?? {};
      const createHandler = onEmptyCreate ?? onCreate;
      return (
        <EmptyState
          icon={lucideByName(empty.icon) ?? undefined}
          title={empty.title ?? "Sin registros"}
          description={normalizeSpanishLabel(empty.message ?? "No hay registros para mostrar.")}
          action={
            createHandler ? { label: empty.actionLabel ?? "Agregar", onClick: createHandler } : undefined
          }
        />
      );
    }
    return null;
  };

  // ── Table view ────────────────────────────────────────────────────────────

  const renderTableView = () => {
    const allSelected = rows.length > 0 && selectedIds.size === rows.length;
    const someSelected = selectedIds.size > 0 && selectedIds.size < rows.length;

    if (loading) {
      return (
        <div className="rounded-md glass-shell-flat overflow-clip">
          <Table>
            <TableHeader>
              <TableRow className="bg-[hsl(var(--muted))]/40 hover:bg-[hsl(var(--muted))]/40">
                <TableHead className="w-10" />
                {visibleColumns.map((col) => (
                  <TableHead key={col.key}>{col.label}</TableHead>
                ))}
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {Array.from({ length: 7 }).map((_, i) => (
                <TableRow key={`sk-${i}`}>
                  <TableCell>
                    <Skeleton className="h-4 w-4 rounded" />
                  </TableCell>
                  {visibleColumns.map((col) => (
                    <TableCell key={`sk-${col.key}-${i}`}>
                      <Skeleton className="h-4 w-full" />
                    </TableCell>
                  ))}
                  <TableCell>
                    <Skeleton className="h-7 w-7 rounded-md" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      );
    }

    const statusView = renderStatusView();
    if (statusView) return statusView;

    return (
      <div className="rounded-md glass-shell-flat overflow-clip">
        <Table {...resize.tableProps(visibleColumns.map((c) => c.key), 88)}>
          <TableHeader>
            <TableRow className="bg-[hsl(var(--muted))]/40 hover:bg-[hsl(var(--muted))]/40">
              <TableHead className="w-10">
                <Checkbox
                  checked={
                    allSelected ? true : someSelected ? "indeterminate" : false
                  }
                  onCheckedChange={handleToggleAll}
                  aria-label="Seleccionar todos"
                />
              </TableHead>
              {visibleColumns.map((col, colIdx) => (
                <TableHead key={col.key} className="relative" {...resize.headerProps(col.key)}>
                  <ColumnHeaderMenu
                    column={col}
                    canMoveLeft={!col.pinned && colIdx > 0}
                    canMoveRight={
                      !col.pinned && colIdx < visibleColumns.length - 1
                    }
                    onHide={handleToggleColumn}
                    onMoveLeft={(key) => {
                      moveColumn(key, "left");
                      schedulePreferenceSave();
                    }}
                    onMoveRight={(key) => {
                      moveColumn(key, "right");
                      schedulePreferenceSave();
                    }}
                    sortDir={sortBy === col.field ? sortDir : null}
                    onSort={(field, dir) => handleSortChange({ sortBy: field, sortDir: dir })}
                  >
                    {col.label}
                  </ColumnHeaderMenu>
                  <ColumnResizeHandle {...resize.handleProps(col.key)} />
                </TableHead>
              ))}
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, rowIndex) => {
              const id = getRowId(row, rowIndex);
              const isSelected = selectedIds.has(id);
              const zebraClass =
                !isSelected && rowIndex % 2 === 1
                  ? "bg-[hsl(var(--muted))]/20"
                  : undefined;
              return (
                <TableRow
                  key={id}
                  data-selected={isSelected || undefined}
                  className={rowOpenHandler ? `${zebraClass ?? ""} cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]` : zebraClass}
                  {...rowOpenProps(rowOpenHandler, row, rowHref?.(row))}
                >
                  <TableCell>
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => handleToggleRow(id)}
                      aria-label="Seleccionar fila"
                    />
                  </TableCell>
                  {visibleColumns.map((col) => (
                    <RunlyTableCell
                      key={`${col.key}-${rowIndex}`}
                      col={col}
                      row={row}
                      componentRegistry={componentRegistry}
                      token={token}
                      apiBaseUrl={apiBaseUrl}
                      companyId={companyId}
                      onView={onView}
                      rowHref={rowHref}
                      alerts={schema.alerts}
                      cardIcon={schema.card?.icon}
                      resized={resize.resized}
                    />
                  ))}
                  <TableCell>
                    <ActionMenu
                      items={rowMenuItems(row)}
                      label="Acciones del registro"
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  };

  // ── List view (stacked rows) — RunlyListView.jsx ─────────────────────────

  const renderListView = () => {
    if (loading) return <RunlyListSkeleton />;
    return renderStatusView() ?? (
      <RunlyListView
        columns={visibleColumns}
        allColumns={allColumns}
        alerts={schema.alerts}
        card={schema.card}
        rows={rows}
        subtitleField={schema.subtitleField ?? null}
        statusField={schema.statusField ?? null}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleRow}
        getRowId={getRowId}
        rowMenuItems={rowMenuItems}
        onView={onView}
        onRowOpen={rowOpenHandler}
        rowHref={rowHref}
        accentColor={accentColor}
        token={token}
        apiBaseUrl={apiBaseUrl}
        companyId={companyId}
      />
    );
  };

  // ── Card grid view ────────────────────────────────────────────────────────

  const renderCardGridView = () => {
    if (loading) {
      return (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={`sk-card-${i}`}
              className="rounded-xl border border-[hsl(var(--border))] p-4 space-y-3"
            >
              <div className="flex items-start gap-3">
                <Skeleton className="h-9 w-9 rounded-xl shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
              <div className="border-t border-[hsl(var(--border))]/50 pt-2.5 space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    const statusView = renderStatusView();
    if (statusView) return statusView;

    const cardColorCol = visibleColumns.find((c) => c.type === "color") ?? null;
    const resolveItemColor = cardColorCol
      ? (row) => resolveColorHex(getByPath(row, cardColorCol.field)) || null
      : null;

    return (
      <RunlyCardView
        columns={visibleColumns}
        allColumns={allColumns}
        alerts={schema.alerts}
        card={schema.card}
        rows={rows}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleRow}
        getRowId={getRowId}
        rowMenuItems={rowMenuItems}
        subtitleField={schema.subtitleField ?? null}
        statusField={schema.statusField ?? null}
        cardMedia={schema.cardMedia ?? null}
        accentColor={accentColor}
        resolveItemColor={resolveItemColor}
        onView={onView}
        onRowOpen={rowOpenHandler}
        rowHref={rowHref}
        token={token}
        apiBaseUrl={apiBaseUrl}
        companyId={companyId}
      />
    );
  };

  const listQuery = String(buildListParams({ search: searchable ? search : "", filters: filterValues, sortBy, sortDir }));

  return (
    <>
      <div className="flex flex-col gap-4">
        {counters ? (
          <RunlyStatusCounters
            counters={counters}
            listCounts={listCounts}
            query={listQuery}
            active={String(filterValues[counters.param] ?? "")}
            onSelect={(value) => {
              setPage(1);
              setFilterValues((current) => ({ ...current, [counters.param]: value }));
            }}
            apiBaseUrl={apiBaseUrl}
            token={token}
            companyId={companyId}
            refreshKey={`${refreshSignal}:${reloadTick}`}
          />
        ) : null}
        <RunlyTableToolbar
          storageKey={storageKey}
          search={searchable ? searchInput : ""}
          onSearchChange={searchable ? setSearchInput : undefined}
          searchPlaceholder={schema?.searchPlaceholder ?? "Buscar..."}
          filterBarFilters={menuFilters}
          filterValues={filterValues}
          onFilterChange={(next) => {
            setPage(1);
            setFilterValues(next);
          }}
          filtersActiveCount={filtersActiveCount}
          onFiltersClear={() => {
            setPage(1);
            setFilterValues({});
          }}
          sortableColumns={sortableColumns}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSortChange}
          showSortMenu={view !== "table"}
          views={["table", "cards", "grid"]}
          view={view}
          onViewChange={setView}
          selectedCount={selectedIds.size}
          onClearSelection={() => setSelectedIds(new Set())}
          totalCount={pagination.total}
          loading={loading}
          onReload={() => setReloadTick((c) => c + 1)}
          actions={toolbarStart || schema.export?.apiPath ? (<>
            {toolbarStart}
            {schema.export?.apiPath ? <RunlyExportMenu
              config={schema.export}
              query={listQuery}
              selectedIds={selectedRows.map((row) => row.id).filter(Boolean)}
              total={pagination.total}
              filtered={filtersActiveCount > 0 || Boolean(search.trim())}
              apiBaseUrl={apiBaseUrl}
              token={token}
              companyId={companyId}
            /> : null}
          </>) : null}
          hiddenColumnCount={hiddenCount}
          onOpenColumnConfig={() => setColumnPanelOpen(true)}
        />
        <div className="contents" onClickCapture={keepView} onKeyDownCapture={(e) => { if (e.key === "Enter") keepView(); }}>
          {view === "cards"
            ? renderListView()
            : view === "grid"
              ? renderCardGridView()
              : renderTableView()}
        </div>
        <TablePaginationFooter
          page={page}
          pageSize={pageSize}
          total={pagination.total}
          onPageChange={setPage}
          onPageSizeChange={handlePageSizeChange}
        />
        {/* Room for the floating BulkActionBar so it never covers the last rows or the pager. */}
        {selectedIds.size > 0 ? <div aria-hidden="true" className="h-16 shrink-0" /> : null}
      </div>

      <ColumnConfigPanel
        open={columnPanelOpen}
        onOpenChange={setColumnPanelOpen}
        allColumns={allColumns}
        columnVisibility={colConfig.columnVisibility}
        onReorder={handleReorderColumns}
        onToggle={handleToggleColumn}
        onReset={handleResetToDefaults}
      />

      <BulkActionBar
        selectedCount={selectedIds.size}
        selectedRows={selectedRows}
        visibleColumns={visibleColumns}
        onClear={() => setSelectedIds(new Set())}
        bulkActions={bulkActions}
        onExportExcel={onExportExcel}
        onExport={onExport}
      />
    </>
  );
}
