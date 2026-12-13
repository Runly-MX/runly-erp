import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FilterToolbar,
  SearchInput,
  cn,
} from "@runly/ui";
import { ArrowUpDown, Boxes, Check, CheckSquare, Columns3, File, LayoutGrid, List, PanelRight, ToggleRight, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from 'react';


const VIEWS = [
  { key: "list", label: "Lista", Icon: List },
  { key: "grid", label: "Cuadrícula", Icon: LayoutGrid },
  { key: "mosaic", label: "Mosaico (proporción original)", Icon: Columns3 },
];

function SegButton({ label, active, disabled, onClick, children }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-10 w-10 items-center justify-center transition-colors disabled:opacity-40",
        active ? "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]/60 hover:text-[hsl(var(--foreground))]",
      )}
    >
      {children}
    </button>
  );
}

const FILTERS = [
  // No value ("Todos") searches name, metadata, content and OCR together.
  { key: 'searchIn', label: 'Buscar en', icon: File, options: [
    { value: 'metadata', label: 'Solo nombre y metadatos' },
    { value: 'content', label: 'Solo contenido del archivo' }, { value: 'ocr', label: 'Solo texto OCR' },
  ] },
  {
    key: "enabled",
    label: "Estado",
    icon: ToggleRight,
    options: [
      { value: "true", label: "Activo" },
      { value: "false", label: "Deshabilitado" },
    ],
  },
  {
    key: "kind",
    label: "Tipo",
    icon: File,
    options: [
      { value: "image", label: "Imagen" },
      { value: "video", label: "Video" },
      { value: "audio", label: "Audio" },
      { value: "pdf", label: "PDF" },
      { value: "sheet", label: "Hoja de cálculo" },
      { value: "csv", label: "CSV" },
      { value: "doc", label: "Documento" },
      { value: "presentation", label: "Presentación" },
      { value: "archive", label: "Comprimido" },
      { value: "text", label: "Texto" },
      { value: "generic", label: "Otro" },
    ],
  },
];

const SORTS = [
  { by: "updatedAt", dir: "desc", label: "Más recientes" },
  { by: "updatedAt", dir: "asc", label: "Más antiguos" },
  { by: "originalName", dir: "asc", label: "Nombre (A-Z)" },
  { by: "originalName", dir: "desc", label: "Nombre (Z-A)" },
  { by: "sizeBytes", dir: "desc", label: "Más pesados" },
  { by: "sizeBytes", dir: "asc", label: "Más ligeros" },
];

// Search + filters + sort + view switch on the shared FilterToolbar (one row
// on desktop; search/filters/view on top and actions below on phones).
// Selection actions live in FilesSelectionBar, not here.
export function FilesToolbar({
  search,
  onSearchChange,
  filters,
  onFiltersChange,
  viewMode,
  onViewModeChange,
  zoom,
  previewOpen,
  onPreviewToggle,
  onSelectVisible,
  sort,
  onSortChange,
  moduleOptions = [],
}) {
  const [draft, setDraft] = useState(search);
  const timer = useRef(null);
  useEffect(() => {
    clearTimeout(timer.current);
    setDraft(search);
  }, [search]);
  useEffect(() => () => clearTimeout(timer.current), []);
  function changeSearch(value) {
    setDraft(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onSearchChange(value), 300);
  }
  const specs = [...FILTERS, { key: "moduleKey", label: "Módulo", icon: Boxes, options: moduleOptions }].filter(
    (filter) => filter.options?.length,
  );
  const current = SORTS.find((item) => item.by === sort.by && item.dir === sort.dir) ?? SORTS[0];

  return (
    <FilterToolbar
      search={
        <SearchInput
          value={draft}
          onChange={(e) => changeSearch(e.target.value)}
          onClear={() => { clearTimeout(timer.current); setDraft(''); onSearchChange(''); }}
          placeholder="Buscar archivo (varios separados por coma)..."
        />
      }
      filterSpecs={specs}
      filterValue={filters}
      onFilterChange={onFiltersChange}
      actions={
        <>
          {(
            <Button type="button" variant="outline" aria-label="Seleccionar visibles" title="Seleccionar visibles" onClick={onSelectVisible}>
              <CheckSquare className="h-4 w-4" />
              <span className="max-2xl:sr-only">Seleccionar visibles</span>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" aria-label="Ordenar">
                <ArrowUpDown className="h-4 w-4" />
                <span className="max-2xl:sr-only">{current.label}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {SORTS.map((item) => (
                <DropdownMenuItem key={item.label} onClick={() => onSortChange({ by: item.by, dir: item.dir })}>
                  <Check className={item === current ? "mr-2 h-4 w-4" : "mr-2 h-4 w-4 opacity-0"} />
                  {item.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      viewSwitch={
        <div className="flex items-center gap-2">
          {viewMode !== "list" && (
            <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-card [@media(hover:none)]:hidden">
              <SegButton label="Más columnas (tiles más pequeños)" disabled={!zoom.canZoomOut} onClick={zoom.zoomOut}>
                <ZoomOut className="h-4 w-4" />
              </SegButton>
              <SegButton label="Menos columnas (tiles más grandes)" disabled={!zoom.canZoomIn} onClick={zoom.zoomIn}>
                <ZoomIn className="h-4 w-4" />
              </SegButton>
            </div>
          )}
          <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-card">
            {VIEWS.map(({ key, label, Icon }) => (
              <SegButton key={key} label={label} active={viewMode === key} onClick={() => onViewModeChange(key)}>
                <Icon className="h-4 w-4" />
              </SegButton>
            ))}
          </div>
          <div className="hidden shrink-0 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-card xl:inline-flex">
            <SegButton label={previewOpen ? "Ocultar vista previa" : "Mostrar vista previa"} active={previewOpen} onClick={onPreviewToggle}>
              <PanelRight className="h-4 w-4" />
            </SegButton>
          </div>
        </div>
      }
    />
  );
}
