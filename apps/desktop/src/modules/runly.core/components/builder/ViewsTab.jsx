// Module Builder — Vistas tab (Etapa 9). TABLE/FORM/DETAIL/PAGE are always
// generated one-per-entity by the compiler (templates/views.js reads
// straight from entity.fields — there is no per-view column config to
// expose yet), so this tab shows those as an informational summary and
// lets the user add/configure the view kinds that DO have a real declarative
// schema: DASHBOARD, KANBAN and the records views (RecordsViewEditors.jsx).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { runly } from "../../../../lib/runly";
import { PreviewBody } from "./PreviewSheet";
import {
  Button,
  Badge,
  TextField,
  SelectField,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@runly/ui";
import {
  Eye, Plus, Trash2, LayoutDashboard, SquareKanban, Table2, Database, Heading, Sigma, Hash, Group, Columns3,
  BarChart3, LineChart, PieChart, CircleDashed, List, Gauge, Subtitles, Type,
} from "lucide-react";
import { addView, updateView, removeView, CUSTOM_VIEW_KINDS, RECORDS_VIEW_KINDS } from "../../lib/builderHelpers";
import { RecordsViewEditor, VIEW_KIND_META } from "./RecordsViewEditors";
import { CodeExtensionsCard } from "./CodeExtensionsCard";

const AGGREGATE_OPTIONS = [
  { value: "count", label: "Conteo", icon: Hash },
  { value: "sum", label: "Suma", icon: Sigma },
  { value: "avg", label: "Promedio", icon: Gauge },
  { value: "min", label: "Mínimo", icon: Sigma },
  { value: "max", label: "Máximo", icon: Sigma },
];
const CHART_OPTIONS = [
  { value: "bar", label: "Barras", icon: BarChart3 },
  { value: "line", label: "Línea", icon: LineChart },
  { value: "pie", label: "Pastel", icon: PieChart },
  { value: "donut", label: "Dona", icon: CircleDashed },
];
const WIDGET_TYPE_OPTIONS = [
  { value: "stat", label: "Estadística", icon: Hash },
  { value: "chart", label: "Gráfica", icon: BarChart3 },
  { value: "list", label: "Lista", icon: List },
];

function WidgetIcon({ type }) {
  const Icon = WIDGET_TYPE_OPTIONS.find((option) => option.value === type)?.icon ?? Hash;
  return <Icon className="h-3.5 w-3.5" />;
}

function numericFields(entity) {
  return (entity?.fields ?? []).filter((f) => ["number", "decimal"].includes(f.type));
}

// dashboard-schema.js forbids `source.aggregate` on list widgets and
// requires it (or groupBy) on stat/chart widgets — switching a widget's
// type in the dropdown without dropping the fields the old type left
// behind produced a definition that failed validation the moment someone
// picked "Lista" for a widget that started as "Estadística" or "Gráfica".
// Found during golden-path QA while building the Dashboard's list widget.
function widgetPatchForTypeChange(widget, nextType) {
  const source = widget.source ?? {};
  if (nextType === "list") {
    const { aggregate, aggregateField, groupBy, ...rest } = source;
    return { type: nextType, chart: undefined, source: rest };
  }
  if (nextType === "stat") {
    const { groupBy, ...rest } = source;
    return { type: nextType, chart: undefined, source: { ...rest, aggregate: rest.aggregate ?? "count" } };
  }
  return { type: nextType, chart: widget.chart ?? "bar", source: { ...source, aggregate: source.aggregate ?? "count" } };
}

function DashboardEditor({ definition, view, onChange, readOnly }) {
  const widgets = view.widgets ?? [];

  function patchWidget(index, patch) {
    const next = [...widgets];
    next[index] = { ...next[index], ...patch };
    onChange(updateView(definition, view.key, { widgets: next }));
  }
  function addWidget() {
    const key = `widget_${widgets.length + 1}`;
    onChange(updateView(definition, view.key, { widgets: [...widgets, { key, type: "stat", title: "Nueva estadística", source: { entity: definition.entities[0]?.key, aggregate: "count" } }] }));
  }
  function removeWidget(index) {
    onChange(updateView(definition, view.key, { widgets: widgets.filter((_, i) => i !== index) }));
  }

  return (
    <div className="space-y-3">
      <TextField
        label="Título del dashboard"
        icon={Heading}
        value={view.title ?? ""}
        disabled={readOnly}
        onChange={(e) => onChange(updateView(definition, view.key, { title: e.target.value }))}
      />
      {widgets.map((widget, index) => {
        const entity = definition.entities.find((e) => e.key === widget.source?.entity);
        return (
          <div key={index} className="rounded-xl border border-[hsl(var(--border))] p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[hsl(var(--muted))]">
                  <WidgetIcon type={widget.type} />
                </span>
                <span className="truncate text-sm font-medium">Widget {index + 1}</span>
              </span>
              {!readOnly && (
                <Button size="icon" variant="ghost" className="text-red-600" aria-label={`Eliminar widget ${index + 1}`} onClick={() => removeWidget(index)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            <TextField
              label="Título del widget"
              icon={Heading}
              placeholder="Ej. Total de registros"
              hint="Se muestra como encabezado del widget en el dashboard."
              value={widget.title ?? ""}
              disabled={readOnly}
              onChange={(e) => patchWidget(index, { title: e.target.value })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField
                label="Tipo"
                options={WIDGET_TYPE_OPTIONS}
                value={widget.type}
                disabled={readOnly}
                onValueChange={(value) => patchWidget(index, widgetPatchForTypeChange(widget, value))}
              />
              <SelectField
                label="Entidad"
                icon={Database}
                options={definition.entities.map((e) => ({ value: e.key, label: e.label }))}
                value={widget.source?.entity ?? ""}
                disabled={readOnly}
                onValueChange={(value) => patchWidget(index, { source: { ...widget.source, entity: value } })}
              />
            </div>
            {widget.type !== "list" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label="Agregación" options={AGGREGATE_OPTIONS} value={widget.source?.aggregate ?? "count"} disabled={readOnly} onValueChange={(value) => patchWidget(index, { source: { ...widget.source, aggregate: value } })} />
                {["sum", "avg", "min", "max"].includes(widget.source?.aggregate) && (
                  <SelectField
                    label="Campo numérico"
                    icon={Hash}
                    options={numericFields(entity).map((f) => ({ value: f.key, label: f.label }))}
                    value={widget.source?.aggregateField ?? ""}
                    disabled={readOnly}
                    onValueChange={(value) => patchWidget(index, { source: { ...widget.source, aggregateField: value } })}
                  />
                )}
              </div>
            )}
            {widget.type === "chart" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label="Agrupar por" icon={Group} options={(entity?.fields ?? []).map((f) => ({ value: f.key, label: f.label }))} value={widget.source?.groupBy ?? ""} disabled={readOnly} onValueChange={(value) => patchWidget(index, { source: { ...widget.source, groupBy: value } })} />
                <SelectField label="Gráfica" options={CHART_OPTIONS} value={widget.chart ?? "bar"} disabled={readOnly} onValueChange={(value) => patchWidget(index, { chart: value })} />
              </div>
            )}
            {widget.type === "list" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField
                  label="Campo principal"
                  icon={Type}
                  options={(entity?.fields ?? []).map((f) => ({ value: f.key, label: f.label }))}
                  value={widget.display?.titleField ?? ""}
                  disabled={readOnly}
                  onValueChange={(value) => patchWidget(index, { display: { ...widget.display, titleField: value } })}
                />
                <SelectField
                  label="Campo secundario (opcional)"
                  icon={Subtitles}
                  options={(entity?.fields ?? []).map((f) => ({ value: f.key, label: f.label }))}
                  value={widget.display?.subtitleField ?? ""}
                  disabled={readOnly}
                  onValueChange={(value) => patchWidget(index, { display: { ...widget.display, subtitleField: value } })}
                />
              </div>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <Button variant="outline" size="sm" onClick={addWidget}>
          <Plus className="h-3.5 w-3.5" />
          Widget
        </Button>
      )}
    </div>
  );
}

function KanbanEditor({ definition, view, onChange, readOnly, capabilities }) {
  const entity = definition.entities.find((e) => e.key === view.entity);
  const groupableFields = (entity?.fields ?? []).filter((f) => (capabilities?.kanbanGroupFieldTypes ?? ["select", "boolean"]).includes(f.type));
  const cardFields = entity?.fields ?? [];

  function patch(p) {
    onChange(updateView(definition, view.key, p));
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Título" icon={Heading} value={view.title ?? ""} disabled={readOnly} onChange={(e) => patch({ title: e.target.value })} />
        <SelectField
          label="Entidad"
          icon={Database}
          options={definition.entities.map((e) => ({ value: e.key, label: e.label }))}
          value={view.entity ?? ""}
          disabled={readOnly}
          onValueChange={(value) => patch({ entity: value, groupBy: null })}
        />
      </div>
      <SelectField
        label="Agrupar por (columnas)"
        icon={Columns3}
        options={groupableFields.map((f) => ({ value: f.key, label: f.label }))}
        value={view.groupBy ?? ""}
        disabled={readOnly}
        onValueChange={(value) => patch({ groupBy: value })}
        placeholder={groupableFields.length ? "Selecciona un campo" : "Esta entidad no tiene campos select/booleanos"}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Título de tarjeta" icon={Type} options={cardFields.map((f) => ({ value: f.key, label: f.label }))} value={view.card?.titleField ?? ""} disabled={readOnly} onValueChange={(value) => patch({ card: { ...view.card, titleField: value } })} />
        <SelectField label="Subtítulo de tarjeta" icon={Subtitles} options={cardFields.map((f) => ({ value: f.key, label: f.label }))} value={view.card?.subtitleField ?? ""} disabled={readOnly} onValueChange={(value) => patch({ card: { ...view.card, subtitleField: value } })} />
      </div>
    </div>
  );
}

function ViewBody({ view, definition, onChange, readOnly, capabilities }) {
  return (
    <>
      {view.kind === "DASHBOARD" && <DashboardEditor definition={definition} view={view} onChange={onChange} readOnly={readOnly} />}
      {view.kind === "KANBAN" && <KanbanEditor definition={definition} view={view} onChange={onChange} readOnly={readOnly} capabilities={capabilities} />}
      {RECORDS_VIEW_KINDS.includes(view.kind) && <RecordsViewEditor definition={definition} view={view} onChange={onChange} readOnly={readOnly} />}
    </>
  );
}

function NewViewDialog({ open, onOpenChange, definition, onCreate }) {
  const [kind, setKind] = useState("CARDS");
  const [entityKey, setEntityKey] = useState(definition.entities[0]?.key ?? "");
  const needsEntity = kind !== "DASHBOARD";
  const entityExists = definition.entities.some((e) => e.key === entityKey);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Nueva vista</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div role="radiogroup" aria-label="Tipo de vista" className="grid gap-2 sm:grid-cols-2">
            {CUSTOM_VIEW_KINDS.map((value) => {
              const meta = VIEW_KIND_META[value];
              const Icon = meta.icon;
              const active = kind === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setKind(value)}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-left transition-colors ${active ? "border-[var(--brand-primary)] bg-[var(--brand-primary)]/5" : "border-[hsl(var(--border))] hover:bg-[hsl(var(--muted))]/40"}`}
                >
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${active ? "bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)]" : "bg-[hsl(var(--muted))]"}`}><Icon className="h-4 w-4" /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{meta.label}</span>
                    <span className="block text-xs text-[hsl(var(--muted-foreground))]">{meta.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {needsEntity && (
            <SelectField
              label="Entidad"
              icon={Database}
              options={definition.entities.map((e) => ({ value: e.key, label: e.label }))}
              value={entityExists ? entityKey : ""}
              onValueChange={setEntityKey}
              placeholder={definition.entities.length ? "Selecciona una entidad" : "Crea una entidad en la pestaña Datos"}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button disabled={needsEntity && !entityExists} onClick={() => onCreate({ kind, entityKey: needsEntity ? entityKey : undefined })}>Crear</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Debounced server preview of ONE view: the same builder preview endpoint (synthetic rows from the
// field types) that the "Vista previa" sheet uses, refreshed after the autosave has persisted a change.
function ViewPreview({ view, definition, projectId, token }) {
  const stamp = JSON.stringify(view) + JSON.stringify(definition.entities ?? []);
  const [settled, setSettled] = useState(stamp);
  useEffect(() => { const timer = setTimeout(() => setSettled(stamp), 2200); return () => clearTimeout(timer); }, [stamp]);
  const query = useQuery({
    queryKey: ["builder-view-preview", projectId, view.key, settled],
    queryFn: () => runly.builder.previewProject(projectId, view.key, token),
    enabled: Boolean(projectId && token),
    placeholderData: (previous) => previous,
    retry: false,
  });
  if (query.isError && !query.data) return <ErrorState title="No se pudo generar la vista previa" description="Se genera con el borrador guardado; revisa que la vista esté completa." />;
  if (!query.data) return <Skeleton className="h-64 w-full" />;
  return <PreviewBody data={query.data.data} definition={definition} />;
}

export function ViewsTab({ definition, onChange, capabilities, readOnly, projectId, token, selectedKey = null, onSelectView }) {
  const [addOpen, setAddOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [pane, setPane] = useState("config");
  const customViews = (definition.views ?? []).filter((v) => CUSTOM_VIEW_KINDS.includes(v.kind));
  const view = customViews.find((v) => v.key === selectedKey) ?? null;

  function handleCreate({ kind, entityKey }) {
    const next = addView(definition, { kind, entityKey });
    const created = next.views[next.views.length - 1];
    onChange(next);
    onSelectView(created.key);
    setAddOpen(false);
  }

  const rowOf = (item) => {
    const meta = VIEW_KIND_META[item.kind] ?? VIEW_KIND_META.DASHBOARD;
    const Icon = meta.icon;
    const entity = definition.entities.find((e) => e.key === item.entity);
    const active = view?.key === item.key;
    return (
      <li key={item.key}>
        <button type="button" aria-current={active ? "true" : undefined} onClick={() => onSelectView(item.key)}
          className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11 ${active ? "bg-(--builder-accent-soft) text-(--builder-accent-text)" : ""}`}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0"><span className="block truncate font-medium">{item.title || meta.label}</span><span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{meta.label}{entity ? ` · ${entity.label}` : ""}</span></span>
        </button>
      </li>
    );
  };

  const list = (
    <nav aria-label="Vistas" className="space-y-2">
      {!readOnly && <Button type="button" size="sm" className="w-full" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Añadir vista</Button>}
      <ul className="space-y-0.5">
        <li>
          <button type="button" aria-current={!view ? "true" : undefined} onClick={() => onSelectView(null)}
            className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-[hsl(var(--muted))] [@media(pointer:coarse)]:min-h-11 ${!view ? "bg-(--builder-accent-soft) text-(--builder-accent-text)" : ""}`}>
            <Table2 className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="font-medium">Vistas incluidas y extensiones</span>
          </button>
        </li>
        {customViews.map(rowOf)}
      </ul>
    </nav>
  );

  const entityMeta = view ? (VIEW_KIND_META[view.kind] ?? VIEW_KIND_META.DASHBOARD) : null;
  const config = view ? (
    <div className="space-y-4 p-4 pb-24">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="truncate text-base font-semibold">{view.title || entityMeta.label}</h2><p className="text-sm text-[hsl(var(--muted-foreground))]">{entityMeta.label}. Después, agrégala al menú en Navegación.</p></div>
        {!readOnly && <Button type="button" size="sm" variant="ghost" className="shrink-0 text-red-600" onClick={() => setConfirmDelete(view)}><Trash2 className="h-4 w-4" />Eliminar</Button>}
      </div>
      <ViewBody view={view} definition={definition} onChange={onChange} readOnly={readOnly} capabilities={capabilities} />
    </div>
  ) : (
    <div className="space-y-4 p-4 pb-24">
      <div className="flex items-start gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 px-4 py-3">
        <Table2 className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm">Cada entidad ya incluye automáticamente <span className="font-medium">Página, Tabla, Formulario y Detalle</span>.</p>
          <div className="flex flex-wrap gap-1.5">{definition.entities.map((entity) => <Badge key={entity.key} variant="outline">{entity.label}</Badge>)}</div>
        </div>
      </div>
      <CodeExtensionsCard definition={definition} onChange={onChange} readOnly={readOnly} />
      {!customViews.length && (
        <EmptyState icon={LayoutDashboard} title="Sin vistas adicionales" description="Añade tarjetas, un calendario, una línea de tiempo, un reporte, un tablero Kanban o un dashboard."
          action={!readOnly ? { label: "Añadir vista", onClick: () => setAddOpen(true) } : undefined} />
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="views-designer">
      <aside className="shrink-0 overflow-y-auto border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 md:w-64 md:border-b-0 md:border-r md:pr-3 max-md:max-h-40">{list}</aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {view && (
          <div className="flex gap-1 border-b border-[hsl(var(--border))] px-3 py-2 xl:hidden" role="group" aria-label="Panel de la vista">
            <Button type="button" size="sm" variant={pane === "config" ? "default" : "outline"} aria-pressed={pane === "config"} onClick={() => setPane("config")}>Configuración</Button>
            <Button type="button" size="sm" variant={pane === "preview" ? "default" : "outline"} aria-pressed={pane === "preview"} onClick={() => setPane("preview")}>Vista previa</Button>
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto ${view && pane === "preview" ? "hidden xl:block" : ""}`}>{config}</div>
          {view && (
            <section aria-label="Vista previa" className={`min-h-0 overflow-y-auto border-l border-[hsl(var(--border))] bg-[hsl(var(--muted))]/30 p-4 pb-24 pr-12 xl:block xl:w-[30rem] ${pane === "preview" ? "block w-full" : "hidden"}`}>
              <p className="mb-3 flex items-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]"><Eye className="h-3.5 w-3.5" />Vista previa con datos de ejemplo del borrador guardado</p>
              <ViewPreview key={view.key} view={view} definition={definition} projectId={projectId} token={token} />
            </section>
          )}
        </div>
      </div>

      {addOpen && <NewViewDialog open={addOpen} onOpenChange={setAddOpen} definition={definition} onCreate={handleCreate} />}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title="Eliminar vista"
        description="Esta vista dejará de estar disponible en el módulo y se quitará del menú."
        confirmLabel="Eliminar"
        onConfirm={() => { onChange((d) => removeView(d, confirmDelete.key)); onSelectView(null); setConfirmDelete(null); }}
      />
    </div>
  );
}
