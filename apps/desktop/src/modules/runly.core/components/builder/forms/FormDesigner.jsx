// Form Designer: the per-entity form/detail layout (tabs > sections > fields) inside the Workspace.
// Library of fields (left), the existing LayoutTree as the canvas (center) and the production
// RunlyForm/RunlyDetail preview with a device width (right). It edits entity.layout of the single
// draft on every change (no "Guardar diseño"); opening an entity writes nothing until you change it.
import { useMemo, useState } from "react";
import { Badge, Button, EmptyState, SelectField, Tabs, TabsContent, TabsList, TabsTrigger, SwitchField, cn } from "@runly/ui";
import { Eye, FormInput, GripVertical, Laptop, Plus, RotateCcw, Smartphone, Sigma, Tablet } from "lucide-react";
import { createDefaultLayout, disableDetailTree, enableDetailTree, hasDetailTree, placeField, pruneLayout, relatedSources, treeOf, unplacedFields, withTree } from "../../../lib/layoutHelpers";
import { updateEntity, updateField, FIELD_TYPE_LABELS } from "../../../lib/builderHelpers";
import { FIELD_TYPE_ICONS, DEFAULT_FIELD_ICON } from "../../../lib/builderFieldIcons";
import { LayoutTree } from "../LayoutTree";
import { DetailSettings } from "../LayoutDesignerSheet";
import { RuleDialog } from "../RuleDialog";
import { LayoutRealPreview } from "../preview/LayoutRealPreview";

const DEVICES = [
  { id: "desktop", label: "Escritorio", icon: Laptop, width: "100%" },
  { id: "tablet", label: "Tablet", icon: Tablet, width: "768px" },
  { id: "phone", label: "Teléfono", icon: Smartphone, width: "390px" },
];

function placementOf(layout) {
  const map = new Map();
  for (const tab of layout.tabs ?? []) for (const section of tab.sections ?? []) for (const key of section.fields ?? []) map.set(key, section.label);
  return map;
}

function Library({ entity, layout, activeSection, readOnly, selectedField, onSelectField, onPlace }) {
  const placed = placementOf(layout);
  const unplaced = new Set(unplacedFields(layout, entity).map((f) => f.key));
  return (
    <div className="space-y-1" role="list" aria-label="Biblioteca de campos">
      {(entity.fields ?? []).map((field) => {
        const Icon = FIELD_TYPE_ICONS[field.type] ?? DEFAULT_FIELD_ICON;
        const computed = field.type === "formula" || field.type === "rollup";
        return (
          <div
            key={field.key}
            role="listitem"
            draggable={!readOnly}
            onDragStart={(event) => { event.dataTransfer.setData("application/x-runly-field", field.key); event.dataTransfer.effectAllowed = "move"; }}
            className={cn("flex items-center gap-2 rounded-md border border-transparent px-1.5 py-1 text-sm hover:bg-[hsl(var(--muted))]", selectedField === field.key && "bg-(--builder-accent-soft)")}
          >
            {!readOnly && <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[hsl(var(--muted-foreground))]" aria-hidden="true" />}
            <button type="button" onClick={() => onSelectField(field.key)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left [@media(pointer:coarse)]:min-h-11">
              <Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{field.label}</span>
                <span className="block truncate text-[11px] text-[hsl(var(--muted-foreground))]">{unplaced.has(field.key) ? "Sin colocar" : `En ${placed.get(field.key)}`}</span>
              </span>
            </button>
            {computed && <Sigma className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-label="Calculado, solo lectura" />}
            {!readOnly && unplaced.has(field.key) && activeSection && (
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Agregar ${field.label} a la sección activa`} onClick={() => onPlace(field.key)}>
                <Plus className="h-4 w-4" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function FieldProps({ entity, fieldKey, readOnly, onPatch }) {
  const field = (entity.fields ?? []).find((f) => f.key === fieldKey);
  if (!field) return <p className="text-sm text-[hsl(var(--muted-foreground))]">Selecciona un campo de la biblioteca para ver sus propiedades.</p>;
  const computed = field.type === "formula" || field.type === "rollup";
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-semibold">{field.label}</p>
        <p className="font-mono text-xs text-[hsl(var(--muted-foreground))]">{field.key} · {FIELD_TYPE_LABELS[field.type] ?? field.type}</p>
      </div>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Etiqueta</span>
        <input
          className="h-9 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 text-sm disabled:opacity-60"
          value={field.label ?? ""}
          disabled={readOnly}
          onChange={(event) => onPatch({ label: event.target.value })}
        />
      </label>
      {computed ? (
        <Badge variant="secondary"><Sigma className="mr-1 h-3 w-3" />Calculado: se muestra como solo lectura</Badge>
      ) : (
        <SwitchField label="Obligatorio" description="No se puede guardar el registro sin este valor." checked={Boolean(field.required)} disabled={readOnly} onChange={(checked) => onPatch({ required: checked })} />
      )}
      <p className="text-xs text-[hsl(var(--muted-foreground))]">La visibilidad condicional se define con el botón de condición de la sección o del campo en el lienzo.</p>
    </div>
  );
}

export function FormDesigner({ definition, onChange, readOnly, entityKey, onSelectEntity }) {
  const entities = definition.entities ?? [];
  const entity = entities.find((e) => e.key === entityKey) ?? entities[0];
  const [kind, setKind] = useState("form");
  const [device, setDevice] = useState("desktop");
  const [activeSection, setActiveSection] = useState(null);
  const [selectedField, setSelectedField] = useState(null);
  const [ruleEdit, setRuleEdit] = useState(null);
  const [pane, setPane] = useState("structure");
  const [side, setSide] = useState("preview");

  const layout = useMemo(() => {
    if (!entity) return null;
    return entity.layout ? pruneLayout(entity.layout, (entity.fields ?? []).map((f) => f.key)) : createDefaultLayout(entity);
  }, [entity]);

  if (!entity) {
    return <div className="p-6"><EmptyState icon={FormInput} title="Sin entidades" description="Crea una entidad en Modelos de datos para diseñar su formulario." /></div>;
  }

  const detailOwnTree = hasDetailTree(layout);
  const editingDetail = kind === "detail" && detailOwnTree;
  const tree = treeOf(layout, editingDetail ? "detail" : "form");
  const previewEntity = { ...entity, layout };
  const fieldsSection = tree.tabs.flatMap((tab) => tab.sections).find((s) => s.type !== "attachments" && s.type !== "related" && s.key === activeSection)?.key ?? null;

  const writeLayout = (next) => onChange((d) => updateEntity(d, entity.key, { layout: next }));
  const changeTree = (nextTree) => writeLayout(withTree(layout, editingDetail ? "detail" : "form", nextTree));
  const patchField = (fieldKey, patch) => onChange((d) => updateField(d, entity.key, fieldKey, patch));
  const place = (fieldKey, sectionKey) => changeTree(placeField(tree, fieldKey, sectionKey));

  const structure = (
    <div className="space-y-4">
      <DetailSettings draft={layout} entity={entity} readOnly={readOnly} onChange={writeLayout} onPatchField={patchField} />
      {kind === "detail" && !detailOwnTree ? (
        <p className="rounded-xl border border-dashed border-[hsl(var(--border))] px-4 py-6 text-center text-sm text-[hsl(var(--muted-foreground))]">
          El detalle usa las mismas pestañas y secciones que el formulario. Activa «Detalle con diseño propio» para organizarlo por separado.
        </p>
      ) : (
        <LayoutTree
          layout={tree}
          entity={entity}
          readOnly={readOnly}
          onChange={changeTree}
          onEditRule={setRuleEdit}
          relatedOptions={relatedSources(definition, entity.key)}
          activeSection={fieldsSection}
          onActivateSection={setActiveSection}
          onDropField={readOnly ? undefined : place}
        />
      )}
    </div>
  );

  const preview = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]"><Eye className="h-3.5 w-3.5" />Vista previa con datos de ejemplo</span>
        <div className="ml-auto flex gap-0.5 rounded-md border border-[hsl(var(--border))] p-0.5" role="group" aria-label="Dispositivo de la vista previa">
          {DEVICES.map(({ id, label, icon: Icon }) => (
            <Button key={id} type="button" size="icon" variant={device === id ? "secondary" : "ghost"} className="h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={label} aria-pressed={device === id} onClick={() => setDevice(id)}><Icon className="h-4 w-4" /></Button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <div className="mx-auto max-w-full" style={{ width: DEVICES.find((d) => d.id === device).width }} data-testid="form-preview">
          <LayoutRealPreview moduleKey={definition.key} icon={definition.icon} entities={entities} entity={previewEntity} kind={kind} />
        </div>
      </div>
    </div>
  );

  const library = (
    <div className="space-y-2">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{readOnly ? "Campos de la entidad." : "Arrastra un campo a una sección, o selecciona una sección y usa +."}</p>
      <Library entity={entity} layout={tree} activeSection={fieldsSection} readOnly={readOnly} selectedField={selectedField} onSelectField={setSelectedField} onPlace={(key) => place(key, fieldsSection)} />
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="form-designer">
      <div className="flex flex-wrap items-center gap-3 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-2">
        <div className="w-56 max-w-full">
          <SelectField label={<span className="sr-only">Entidad</span>} options={entities.map((e) => ({ value: e.key, label: e.label || e.key }))} value={entity.key} onValueChange={(key) => { setActiveSection(null); setSelectedField(null); onSelectEntity(key); }} />
        </div>
        <Tabs value={kind} onValueChange={setKind}>
          <TabsList><TabsTrigger value="form">Formulario</TabsTrigger><TabsTrigger value="detail">Detalle</TabsTrigger></TabsList>
        </Tabs>
        {kind === "detail" && (
          <SwitchField label="Detalle con diseño propio" checked={detailOwnTree} disabled={readOnly} onChange={(checked) => writeLayout(checked ? enableDetailTree(layout) : disableDetailTree(layout))} />
        )}
        <Badge variant="outline">{entity.layout ? "Diseño personalizado" : "Diseño automático"}</Badge>
        {!readOnly && entity.layout && (
          <Button type="button" size="sm" variant="ghost" onClick={() => writeLayout(undefined)}><RotateCcw className="h-3.5 w-3.5" />Usar diseño automático</Button>
        )}
      </div>

      <div className="hidden min-h-0 flex-1 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)_minmax(0,26rem)] xl:grid-cols-[17rem_minmax(0,1fr)_minmax(0,30rem)]">
        <aside className="min-h-0 overflow-y-auto border-r border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3" aria-label="Campos">{library}</aside>
        <div className="min-h-0 overflow-y-auto bg-[hsl(var(--muted))]/30 p-4">{structure}</div>
        <aside className="flex min-h-0 flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--card))]" aria-label="Inspector">
          <Tabs value={side} onValueChange={setSide} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="m-3 mb-0 self-start"><TabsTrigger value="preview">Vista previa</TabsTrigger><TabsTrigger value="field">Campo</TabsTrigger></TabsList>
            <TabsContent value="preview" className="min-h-0 flex-1 overflow-y-auto p-3 pr-[4.5rem] pb-24">{preview}</TabsContent>
            <TabsContent value="field" className="min-h-0 flex-1 overflow-y-auto p-3 pr-[4.5rem]"><FieldProps entity={entity} fieldKey={selectedField} readOnly={readOnly} onPatch={(patch) => patchField(selectedField, patch)} /></TabsContent>
          </Tabs>
        </aside>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:hidden">
        <Tabs value={pane} onValueChange={setPane} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="m-3 mb-0 self-start"><TabsTrigger value="fields">Campos</TabsTrigger><TabsTrigger value="structure">Estructura</TabsTrigger><TabsTrigger value="preview">Vista previa</TabsTrigger></TabsList>
          <TabsContent value="fields" className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">{library}<div className="mt-4 border-t border-[hsl(var(--border))] pt-3"><FieldProps entity={entity} fieldKey={selectedField} readOnly={readOnly} onPatch={(patch) => patchField(selectedField, patch)} /></div></TabsContent>
          <TabsContent value="structure" className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">{structure}</TabsContent>
          <TabsContent value="preview" className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">{preview}</TabsContent>
        </Tabs>
      </div>

      <RuleDialog
        open={Boolean(ruleEdit)}
        onOpenChange={(next) => !next && setRuleEdit(null)}
        title={ruleEdit?.title ?? ""}
        rule={ruleEdit?.rule ?? null}
        fields={entity.fields ?? []}
        excludeFields={ruleEdit?.excludeFields ?? []}
        onSave={(rule) => changeTree(ruleEdit.apply(rule))}
      />
    </div>
  );
}
