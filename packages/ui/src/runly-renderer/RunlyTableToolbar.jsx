import { Columns3, RefreshCw } from "lucide-react";
import { Button } from "../components/Button.jsx";
import { Badge } from "../components/Badge.jsx";
import { SearchInput } from "../components/SearchInput.jsx";
import { FilterMenu } from "../components/FilterMenu.jsx";
import { ActiveFilterChips } from "../components/ActiveFilterChips.jsx";
import { ViewModeSwitch } from "../components/ViewModeSwitch.jsx";
import { RunlySortMenu } from "./RunlySortMenu.jsx";

export function RunlyTableToolbar({
  storageKey,
  search = "",
  onSearchChange,
  searchPlaceholder = "Buscar...",
  filterBarFilters = [],
  filterValues = {},
  onFilterChange,
  filtersActiveCount = 0,
  onFiltersClear,
  sortableColumns = [],
  sortBy = "",
  sortDir = "asc",
  onSortChange,
  showSortMenu = false,
  views = ["table", "cards", "grid"],
  view,
  onViewChange,
  selectedCount = 0,
  onClearSelection,
  totalCount = 0,
  loading = false,
  onReload,
  hiddenColumnCount = 0,
  onOpenColumnConfig,
  actions = null,
}) {
  const reload = (
    <Button
      variant="ghost"
      size="sm"
      className="h-9 w-9 shrink-0 rounded-(--button-radius-sm,var(--radius-md)) p-0"
      onClick={onReload}
      title="Recargar"
      aria-label="Recargar"
    >
      <RefreshCw className="h-4 w-4" />
    </Button>
  );
  const showSecondRow = Boolean(actions) || selectedCount > 0 || loading || totalCount > 0;
  return (
    <div className="flex flex-col gap-2">
      {/* Row 1: Controls — search + filters + sort + view mode switch */}
      <div className="flex flex-wrap items-center gap-2">
        {onSearchChange && (
          <SearchInput
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="min-w-48 flex-1"
          />
        )}

        {filterBarFilters.length > 0 && (
          <FilterMenu
            filters={filterBarFilters}
            value={filterValues}
            onChange={onFilterChange}
          />
        )}

        {/* Table view sorts from the column headers; list/grid views have
            no headers, so they get a compact sort menu instead. */}
        {showSortMenu && sortableColumns.length > 0 && (
          <div className="hidden sm:block">
            <RunlySortMenu
              columns={sortableColumns}
              sortBy={sortBy}
              sortDir={sortDir}
              onSortChange={onSortChange}
            />
          </div>
        )}

        {views.length > 1 && (
          <ViewModeSwitch
            modes={views}
            value={view}
            onChange={onViewChange}
            storageKey={storageKey}
          />
        )}

        {onOpenColumnConfig && (
          <Button
            variant="outline"
            size="sm"
            className="relative h-9 gap-1.5 rounded-(--button-radius-sm,var(--radius-md)) px-3 text-xs"
            onClick={onOpenColumnConfig}
            title="Configurar columnas"
          >
            <Columns3 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Columnas</span>
            {hiddenColumnCount > 0 && (
              <Badge
                variant="secondary"
                className="absolute -right-1.5 -top-1.5 h-4 min-w-4 px-1 text-[10px] leading-none"
              >
                {hiddenColumnCount}
              </Badge>
            )}
          </Button>
        )}

        {!actions && reload}
      </div>

      {filterBarFilters.length > 0 && (
        <ActiveFilterChips
          filters={filterBarFilters}
          value={filterValues}
          onChange={onFilterChange}
        />
      )}

      {/* Row 2: count/selection left, actions + reload right. Without actions, reload stays in row 1. */}
      {showSecondRow && (
      <div className="flex min-h-7 items-center gap-2">
        {selectedCount > 0 ? (
          <>
            <span className="text-xs font-medium tabular-nums text-[hsl(var(--foreground))]">
              {selectedCount} seleccionados
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={onClearSelection}
            >
              Limpiar selección
            </Button>
          </>
        ) : (
          !loading &&
          totalCount > 0 && (
            <span className="text-xs tabular-nums text-[hsl(var(--muted-foreground))]">
              {totalCount} registros
            </span>
          )
        )}

        {actions && (
          <div className="ml-auto flex items-center gap-2">
            {actions}
            {reload}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
