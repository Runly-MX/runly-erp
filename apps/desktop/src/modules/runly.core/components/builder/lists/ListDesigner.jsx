// "Listas" section of the Builder: entity.list, with the production RunlyTable as preview.
// Opening an entity writes nothing; the first change stores the whole design.
import { useState } from "react";
import { Badge, Button, CheckboxField, EmptyState, IconPickerField, SelectField, Tabs, TabsContent, TabsList, TabsTrigger, TextField } from "@runly/ui";
import { RotateCcw, Table2 } from "lucide-react";
import { LIST_MAX_FACTS, LIST_MAX_FILTERS, LIST_SORT_SYSTEM_FIELDS, isListImageField, isListSortableField, isSameModuleRelation } from "@runly/module-compiler/browser";
import { buildModuleIconOptions, updateEntity } from "../../../lib/builderHelpers";
import { isColumnField, isReadable, isSelect, listDraft, pruneList } from "../../../lib/listHelpers";
import { useMediaQuery } from "../workspace/useWorkspaceLayout";
import { ListAlertsEditor } from "./ListAlertsEditor";
import { ListColumnsEditor } from "./ListColumnsEditor";
import { ListPreview } from "./ListPreview";

const NONE = "__none__";
// Same names as the switch on the list itself (ViewModeSwitch).
const VIEWS = [{ value: "table", label: "Tabla" }, { value: "cards", label: "Tarjetas" }, { value: "grid", label: "Cuadrícula" }];
const DIRECTIONS = [{ value: "asc", label: "Ascendente (A a Z, más antiguo primero)" }, { value: "desc", label: "Descendente (Z a A, más reciente primero)" }];
const SYSTEM_LABELS = { created_at: "Fecha de creación", updated_at: "Última actualización" };

const fieldOptions = (fields, noneLabel) => [{ value: NONE, label: noneLabel }, ...fields.map((field) => ({ value: field.key, label: field.label || field.key }))];
const fromOption = (value) => (value === NONE ? undefined : value);

function Group({ title, hint, children }) {
  return (
    <section className="space-y-3 py-5 first:pt-0">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-[hsl(var(--muted-foreground))]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function ListConfig({ definition, entity, list, readOnly, capabilities, onPatch }) {
  const fields = entity.fields ?? [];
  const readable = fields.filter(isReadable);
  const selects = fields.filter(isSelect);
  const images = fields.filter(isListImageField);
  const relations = fields.filter(isSameModuleRelation);
  const columns = list.columns ?? fields.slice(0, 5).filter(isColumnField).map((field) => ({ field: field.key }));
  const filters = list.filters ?? [];
  const facts = list.card?.facts ?? [];
  const icons = buildModuleIconOptions(capabilities?.iconNames);
  const patchCard = (patch) => onPatch({ card: { ...list.card, ...patch } });
  const toggle = (items, key) => (items.includes(key) ? items.filter((item) => item !== key) : [...items, key]);

  const pick = (label, prop, options, noneLabel, hint) => (
    <SelectField label={label} hint={hint} options={fieldOptions(options, noneLabel)} value={list[prop] ?? NONE} disabled={readOnly} onValueChange={(value) => onPatch({ [prop]: fromOption(value) })} />
  );

  return (
    <div className="divide-y divide-[hsl(var(--border))]">
      <Group title="Lo principal">
        {pick("Título", "primaryField", readable, "Ninguno")}
        {pick("Segunda línea", "subtitleField", readable, "Ninguna")}
        {images.length
          ? pick("Foto", "imageField", images, "Ninguna")
          : <p className="text-xs text-[hsl(var(--muted-foreground))]">Para mostrar una foto, crea un campo Archivo de tipo Imagen.</p>}
        {pick("Estado", "statusField", selects, "Ninguno")}
        <SelectField label="Vista inicial" options={[{ value: NONE, label: "Según el dispositivo" }, ...VIEWS]} value={list.defaultView ?? NONE} disabled={readOnly} onValueChange={(value) => onPatch({ defaultView: fromOption(value) })} />
        <SelectField
          label="Orden inicial"
          options={[
            { value: NONE, label: "Lo más reciente primero" },
            ...fields.filter(isListSortableField).map((field) => ({ value: field.key, label: field.label || field.key })),
            ...LIST_SORT_SYSTEM_FIELDS.map((value) => ({ value, label: SYSTEM_LABELS[value] ?? value })),
          ]}
          value={list.defaultSort?.field ?? NONE}
          disabled={readOnly}
          onValueChange={(value) => onPatch({ defaultSort: value === NONE ? undefined : { field: value, direction: list.defaultSort?.direction ?? "asc" } })}
        />
        {list.defaultSort && (
          <SelectField label="Dirección" options={DIRECTIONS} value={list.defaultSort.direction} disabled={readOnly} onValueChange={(direction) => onPatch({ defaultSort: { ...list.defaultSort, direction } })} />
        )}
      </Group>

      <Group title="Columnas">
        <ListColumnsEditor fields={fields} columns={columns} readOnly={readOnly} onChange={(next) => onPatch({ columns: next })} />
      </Group>

      <Group title="Filtros y contadores">
        {selects.length ? (
          <>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">Filtrar por</legend>
              {selects.map((field) => {
                const checked = filters.includes(field.key);
                return <CheckboxField key={field.key} label={field.label || field.key} checked={checked} disabled={readOnly || (!checked && filters.length >= LIST_MAX_FILTERS)} onChange={() => onPatch({ filters: toggle(filters, field.key) })} />;
              })}
            </fieldset>
            {pick("Contadores", "counters", selects, "Ninguno", "Muestra cuántos registros hay en cada estado y filtra al tocarlos.")}
          </>
        ) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Crea un campo de selección para filtrar y contar por estado.</p>}
      </Group>

      <Group title="Carpetas" hint="Un panel a la izquierda con los registros relacionados, para filtrar la lista.">
        {relations.length ? (
          <>
            <SelectField label="Agrupar por" options={fieldOptions(relations, "Sin carpetas")} value={list.folders?.field ?? NONE} disabled={readOnly}
              onValueChange={(value) => onPatch({ folders: value === NONE ? undefined : { ...list.folders, field: value } })} />
            {list.folders && (
              <TextField label="Título del panel (opcional)" value={list.folders.title ?? ""} disabled={readOnly} onChange={(event) => onPatch({ folders: { field: list.folders.field, ...(event.target.value ? { title: event.target.value } : {}) } })} />
            )}
          </>
        ) : <p className="text-xs text-[hsl(var(--muted-foreground))]">Necesitas un campo de relación con otra entidad de este módulo.</p>}
      </Group>

      <Group title="Tarjetas">
        <IconPickerField label="Icono cuando no hay foto" placeholder="El del módulo" value={list.card?.icon} disabled={readOnly} icons={icons.length ? icons : undefined} onChange={(icon) => patchCard({ icon })} />
        {!readOnly && list.card?.icon && (
          <Button type="button" size="sm" variant="ghost" onClick={() => patchCard({ icon: undefined })}><RotateCcw className="h-3.5 w-3.5" />Usar el icono {definition.icon ? "del módulo" : "predeterminado"}</Button>
        )}
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium">Datos (hasta {LIST_MAX_FACTS})</legend>
          {readable.map((field) => {
            const checked = facts.includes(field.key);
            return <CheckboxField key={field.key} label={field.label || field.key} checked={checked} disabled={readOnly || (!checked && facts.length >= LIST_MAX_FACTS)} onChange={() => patchCard({ facts: toggle(facts, field.key) })} />;
          })}
        </fieldset>
        {[["start", "Pie izquierdo"], ["end", "Pie derecho"]].map(([side, label]) => (
          <SelectField key={side} label={label} options={fieldOptions(readable, "Nada")} value={list.card?.footer?.[side] ?? NONE} disabled={readOnly}
            onValueChange={(value) => patchCard({ footer: { ...list.card?.footer, [side]: fromOption(value) } })} />
        ))}
      </Group>

      <Group title="Avisos" hint="Señalan los registros que necesitan atención, en la lista y en el detalle.">
        <ListAlertsEditor key={entity.key} fields={fields} alerts={list.alerts ?? []} readOnly={readOnly} onChange={(alerts) => onPatch({ alerts })} />
      </Group>
    </div>
  );
}

export function ListDesigner({ definition, onChange, readOnly, entityKey, onSelectEntity, capabilities }) {
  const entities = definition.entities ?? [];
  const entity = entities.find((item) => item.key === entityKey) ?? entities[0];
  const [pane, setPane] = useState("design");
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  if (!entity) {
    return <div className="p-6"><EmptyState icon={Table2} title="Sin entidades" description="Crea una entidad en Modelos de datos para diseñar su lista." /></div>;
  }

  const list = pruneList(listDraft(entity), entity.fields);
  const write = (next) => onChange((current) => updateEntity(current, entity.key, { list: next }));
  const config = <ListConfig definition={definition} entity={entity} list={list} readOnly={readOnly} capabilities={capabilities} onPatch={(patch) => write(pruneList({ ...list, ...patch }, entity.fields))} />;
  const preview = <ListPreview definition={definition} entity={entity} list={list} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="list-designer">
      <div className="flex flex-wrap items-center gap-3 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-2">
        <div className="w-56 max-w-full">
          <SelectField label={<span className="sr-only">Entidad</span>} options={entities.map((item) => ({ value: item.key, label: item.label || item.key }))} value={entity.key} onValueChange={onSelectEntity} />
        </div>
        <Badge variant="outline">{entity.list ? "Diseño personalizado" : "Diseño automático"}</Badge>
        {!readOnly && entity.list && (
          <Button type="button" size="sm" variant="ghost" onClick={() => write(undefined)}><RotateCcw className="h-3.5 w-3.5" />Usar diseño automático</Button>
        )}
      </div>

      {isDesktop ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,22rem)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
          <div className="min-h-0 overflow-y-auto border-r border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 pb-24">{config}</div>
          <div className="min-h-0 overflow-y-auto bg-[hsl(var(--muted))]/30 p-4 pr-[4.5rem] pb-24">{preview}</div>
        </div>
      ) : (
        <Tabs value={pane} onValueChange={setPane} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="m-3 mb-0 self-start"><TabsTrigger value="design">Diseño</TabsTrigger><TabsTrigger value="preview">Vista previa</TabsTrigger></TabsList>
          <TabsContent value="design" className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">{config}</TabsContent>
          <TabsContent value="preview" className="min-h-0 flex-1 overflow-y-auto p-3 pb-24">{preview}</TabsContent>
        </Tabs>
      )}
    </div>
  );
}
