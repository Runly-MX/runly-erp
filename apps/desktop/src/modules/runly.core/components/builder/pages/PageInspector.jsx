// Inspector of the page designer: every control is generated from the engine's component registry
// (PAGE_COMPONENTS), so the designer can only author what the contract accepts.
import { Button, CheckboxField, SelectField, SwitchField, TextField } from "@runly/ui";
import { Copy, ArrowUp, ArrowDown, Plus, Trash2 } from "lucide-react";
import { PAGE_COMPONENTS, PAGE_DEVICES } from "@runly/module-engine/browser";

const OPERATORS = [["eq", "es igual a"], ["neq", "distinto de"], ["gt", "mayor que"], ["gte", "mayor o igual"], ["lt", "menor que"], ["lte", "menor o igual"], ["isNull", "está vacío"]].map(([value, label]) => ({ value, label }));
const AGGREGATES = [["count", "Conteo"], ["sum", "Suma"], ["avg", "Promedio"], ["min", "Mínimo"], ["max", "Máximo"]].map(([value, label]) => ({ value, label }));
const DEVICE_LABEL = { mobile: "Móvil", tablet: "Tablet", desktop: "Escritorio" };
const NUMERIC = ["number", "decimal", "rollup", "formula"];
const opt = (list, v = (x) => x.key, l = (x) => x.label ?? x.key) => list.map((x) => ({ value: v(x), label: l(x) }));

function PropControl({ name, rule, value, entity, onChange, pages, disabled }) {
  const label = LABELS[name] ?? name;
  if (rule.type === "string") return <TextField label={label} value={value ?? ""} maxLength={rule.max} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)} />;
  if (rule.type === "int") return <TextField label={label} type="number" min={rule.min} max={rule.max} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />;
  if (rule.type === "enum") return <SelectField label={label} options={rule.values.map((v) => ({ value: v, label: v }))} value={value ?? ""} disabled={disabled} onValueChange={(v) => onChange(v || undefined)} />;
  if (rule.type === "boolean") return <SwitchField label={label} checked={Boolean(value)} disabled={disabled} onChange={(on) => onChange(on || undefined)} />;
  if (rule.type === "fields") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-[hsl(var(--muted-foreground))]">{label}</legend>
        <div className="grid grid-cols-2 gap-1">{(entity?.fields ?? []).map((f) => <CheckboxField key={f.key} label={f.label ?? f.key} checked={selected.includes(f.key)} disabled={disabled} onChange={(on) => onChange((on ? [...selected, f.key] : selected.filter((k) => k !== f.key)).slice(0, rule.max))} />)}</div>
      </fieldset>
    );
  }
  if (rule.type === "responsive") {
    const current = typeof value === "number" ? { base: value } : value ?? {};
    return (
      <div className="space-y-1">
        <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">{label} (móvil / tablet / escritorio)</p>
        <div className="grid grid-cols-3 gap-2">{[["base", "Móvil"], ["md", "Tablet"], ["lg", "Escritorio"]].map(([key, text]) => <TextField key={key} aria-label={text} placeholder={text} type="number" min={rule.min} max={rule.max} value={current[key] ?? ""} disabled={disabled} onChange={(e) => { const next = { ...current, [key]: e.target.value === "" ? undefined : Number(e.target.value) }; for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]; onChange(Object.keys(next).length ? next : undefined); }} />)}</div>
      </div>
    );
  }
  if (rule.type === "link") {
    const link = value ?? {};
    const target = pages.find((p) => p.key === link.page);
    const targetParams = target ? [...String(target.schema?.path ?? "").matchAll(/\/:([a-z][a-zA-Z0-9]*)/g)].map((m) => m[1]) : [];
    return (
      <div className="space-y-2">
        <SelectField label={label === "open" ? "Abrir página al elegir" : "Al terminar ir a"} options={[{ value: "", label: "Ninguna" }, ...pages.map((p) => ({ value: p.key, label: p.schema?.title ?? p.key }))]} value={link.page ?? ""} disabled={disabled} onValueChange={(page) => onChange(page ? { page } : undefined)} />
        {targetParams.map((param) => <SelectField key={param} label={`Parámetro «${param}» ← campo`} options={[{ value: "id", label: "id" }, ...opt(entity?.fields ?? [])]} value={link.params?.[param] ?? ""} disabled={disabled} onValueChange={(field) => onChange({ ...link, params: { ...(link.params ?? {}), [param]: field } })} />)}
      </div>
    );
  }
  return null;
}
const LABELS = { text: "Texto", level: "Nivel", description: "Descripción", title: "Título", label: "Etiqueta", tone: "Tono", maxWidth: "Ancho máximo", gap: "Espaciado", align: "Alineación", stack: "Apilar en", span: "Ancho (de 12)", order: "Orden", columns: "Columnas", open: "open", onSuccess: "onSuccess", format: "Formato", currency: "Moneda", chart: "Tipo de gráfico", titleField: "Campo del título", subtitleField: "Campo del subtítulo", emptyText: "Texto sin registros", fields: "Campos", mode: "Modo", variant: "Estilo" };

function Filters({ filters = [], entity, params, onChange, disabled }) {
  const fields = [{ value: "id", label: "id" }, ...opt(entity?.fields ?? [])];
  const patch = (i, change) => onChange(filters.map((f, j) => (j === i ? { ...f, ...change } : f)));
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Filtros</p>
      {filters.map((f, i) => (
        <div key={i} className="space-y-1 rounded-md border border-[hsl(var(--border))] p-2">
          <SelectField label="Campo" options={fields} value={f.field ?? ""} disabled={disabled} onValueChange={(field) => patch(i, { field })} />
          <SelectField label="Condición" options={OPERATORS} value={f.operator ?? "eq"} disabled={disabled} onValueChange={(operator) => patch(i, { operator })} />
          {f.operator !== "isNull" ? (
            <SelectField label="Valor desde" options={[{ value: "literal", label: "Valor fijo" }, ...params.map((p) => ({ value: `param:${p}`, label: `Parámetro de la página «${p}»` }))]} value={f.value && typeof f.value === "object" ? `param:${f.value.param}` : "literal"} disabled={disabled} onValueChange={(v) => patch(i, { value: v.startsWith("param:") ? { param: v.slice(6) } : "" })} />
          ) : null}
          {f.operator !== "isNull" && !(f.value && typeof f.value === "object") ? <TextField label="Valor" value={f.value ?? ""} disabled={disabled} onChange={(e) => patch(i, { value: e.target.value })} /> : null}
          {!disabled ? <Button type="button" size="sm" variant="ghost" className="text-red-600" onClick={() => onChange(filters.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-3.5 w-3.5" />Quitar filtro</Button> : null}
        </div>
      ))}
      {!disabled && filters.length < 6 ? <Button type="button" size="sm" variant="outline" onClick={() => onChange([...filters, { field: "", operator: "eq", value: "" }])}><Plus className="mr-1 h-3.5 w-3.5" />Agregar filtro</Button> : null}
    </div>
  );
}

function SourceEditor({ node, definition, params, onPatch, disabled }) {
  const spec = PAGE_COMPONENTS[node.type];
  const source = node.source ?? {};
  const entity = definition.entities.find((e) => e.key === source.entity);
  const fields = opt(entity?.fields ?? []);
  const set = (change) => onPatch({ source: change });
  return (
    <div className="space-y-3">
      <SelectField label="Entidad" options={opt(definition.entities)} value={source.entity ?? ""} disabled={disabled} onValueChange={(v) => set({ entity: v, groupBy: undefined, aggregateField: undefined, filters: undefined, orderBy: undefined })} />
      {["aggregate", "series"].includes(spec.data) ? <SelectField label="Cálculo" options={AGGREGATES} value={source.aggregate ?? "count"} disabled={disabled} onValueChange={(aggregate) => set({ aggregate, aggregateField: aggregate === "count" ? undefined : source.aggregateField })} /> : null}
      {["aggregate", "series"].includes(spec.data) && source.aggregate && source.aggregate !== "count" ? <SelectField label="Campo numérico" options={opt((entity?.fields ?? []).filter((f) => NUMERIC.includes(f.type)))} value={source.aggregateField ?? ""} disabled={disabled} onValueChange={(aggregateField) => set({ aggregateField })} /> : null}
      {spec.data === "series" ? <SelectField label="Agrupar por" options={fields} value={source.groupBy ?? ""} disabled={disabled} onValueChange={(groupBy) => set({ groupBy })} /> : null}
      {["records", "table"].includes(spec.data) ? <SelectField label="Ordenar por" options={[{ value: "created_at", label: "Fecha de creación" }, ...fields]} value={source.orderBy?.field ?? ""} disabled={disabled} onValueChange={(field) => set({ orderBy: { field, direction: source.orderBy?.direction ?? "desc" } })} /> : null}
      {source.orderBy ? <SelectField label="Dirección" options={[{ value: "desc", label: "Descendente" }, { value: "asc", label: "Ascendente" }]} value={source.orderBy.direction} disabled={disabled} onValueChange={(direction) => set({ orderBy: { ...source.orderBy, direction } })} /> : null}
      {spec.data === "records" ? <TextField label="Máximo de registros (1-100)" type="number" min={1} max={100} value={source.limit ?? ""} disabled={disabled} onChange={(e) => set({ limit: e.target.value === "" ? undefined : Number(e.target.value) })} /> : null}
      {spec.data === "table" ? <TextField label="Registros por página (1-100)" type="number" min={1} max={100} value={source.pageSize ?? ""} disabled={disabled} onChange={(e) => set({ pageSize: e.target.value === "" ? undefined : Number(e.target.value) })} /> : null}
      {spec.data === "record" || (spec.data === "form" && node.props?.mode === "edit") ? <SelectField label="Parámetro con el id del registro" options={params.map((p) => ({ value: p, label: p }))} value={source.recordParam ?? ""} disabled={disabled} onValueChange={(recordParam) => set({ recordParam })} /> : null}
      {["aggregate", "series", "records", "table"].includes(spec.data) ? <Filters filters={source.filters} entity={entity} params={params} disabled={disabled} onChange={(filters) => set({ filters: filters.length ? filters : undefined })} /> : null}
    </div>
  );
}

function ActionEditor({ action, slot, definition, pages, onChange, onRemove, disabled }) {
  const entity = definition.entities.find((e) => e.key === action.entity);
  const placement = slot === "single" ? "toolbar" : slot;
  const type = action.type ?? "entityAction";
  return (
    <div className="space-y-1 rounded-md border border-[hsl(var(--border))] p-2">
      <SelectField label="Qué hace" options={[{ value: "entityAction", label: "Ejecutar una acción" }, { value: "navigate", label: "Ir a una página" }, { value: "openForm", label: "Abrir formulario de alta" }]} value={type} disabled={disabled || slot === "row" || slot === "bulk" || slot === "detail"} onValueChange={(t) => onChange({ type: t })} />
      {type !== "navigate" ? <SelectField label="Entidad" options={opt(definition.entities)} value={action.entity ?? ""} disabled={disabled} onValueChange={(entityKey) => onChange({ ...action, entity: entityKey, action: undefined })} /> : null}
      {type === "entityAction" ? <SelectField label="Acción" options={opt((entity?.actions ?? []).filter((a) => (a.placements ?? []).includes(placement)))} value={action.action ?? ""} disabled={disabled} onValueChange={(a) => onChange({ ...action, action: a })} /> : null}
      {type === "navigate" ? <SelectField label="Página" options={pages.map((p) => ({ value: p.key, label: p.schema?.title ?? p.key }))} value={action.page ?? ""} disabled={disabled} onValueChange={(page) => onChange({ ...action, page })} /> : null}
      {onRemove && !disabled ? <Button type="button" size="sm" variant="ghost" className="text-red-600" onClick={onRemove}><Trash2 className="mr-1 h-3.5 w-3.5" />Quitar</Button> : null}
    </div>
  );
}

function ActionsEditor({ node, spec, definition, pages, onPatch, disabled }) {
  if (spec.actions?.includes("single")) {
    const action = node.actions?.primary ?? node.actions ?? { type: "openForm" };
    return <ActionEditor action={action} slot="single" definition={definition} pages={pages} disabled={disabled} onChange={(next) => onPatch({ actions: next })} />;
  }
  const slots = { row: "Acciones por fila", bulk: "Acciones masivas", toolbar: "Barra de herramientas", detail: "Acciones del registro" };
  return (
    <div className="space-y-3">
      {spec.actions.map((slot) => {
        const list = node.actions?.[slot] ?? [];
        const entityKey = node.source?.entity;
        const write = (next) => onPatch({ actions: { ...(node.actions ?? {}), [slot]: next.length ? next : undefined } });
        return (
          <div key={slot} className="space-y-2">
            <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">{slots[slot]}</p>
            {list.map((action, i) => <ActionEditor key={i} action={action} slot={slot} definition={definition} pages={pages} disabled={disabled} onChange={(next) => write(list.map((a, j) => (j === i ? next : a)))} onRemove={() => write(list.filter((_, j) => j !== i))} />)}
            {!disabled && list.length < 6 ? <Button type="button" size="sm" variant="outline" onClick={() => write([...list, { type: "entityAction", entity: entityKey, scope: slot === "row" ? "record" : slot === "bulk" ? "selection" : undefined }])}><Plus className="mr-1 h-3.5 w-3.5" />Agregar</Button> : null}
          </div>
        );
      })}
    </div>
  );
}

export function PageInspector({ node, definition, pages, params, onPatch, onDuplicate, onRemove, onShift, disabled }) {
  if (!node) return <p className="p-4 text-sm text-[hsl(var(--muted-foreground))]">Selecciona un componente en el lienzo o en el árbol para configurarlo.</p>;
  const spec = PAGE_COMPONENTS[node.type];
  const entity = definition.entities.find((e) => e.key === node.source?.entity);
  const visible = node.visible ?? {};
  return (
    <div className="space-y-4 p-3">
      <div className="flex items-center justify-between gap-2">
        <div><p className="text-sm font-semibold">{spec.label}</p><p className="text-xs text-[hsl(var(--muted-foreground))]">{node.id}</p></div>
        {!disabled ? (
          <div className="flex gap-1">
            <Button type="button" size="icon" variant="ghost" aria-label="Subir" onClick={() => onShift(-1)}><ArrowUp className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" aria-label="Bajar" onClick={() => onShift(1)}><ArrowDown className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" aria-label="Duplicar" onClick={onDuplicate}><Copy className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" className="text-red-600" aria-label="Eliminar" onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ) : null}
      </div>
      {Object.keys(spec.props).length ? <section className="space-y-3"><h3 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Propiedades</h3>{Object.entries(spec.props).map(([name, rule]) => <PropControl key={name} name={name} rule={rule} value={node.props?.[name]} entity={entity} pages={pages} disabled={disabled} onChange={(value) => onPatch({ props: { [name]: value } })} />)}</section> : null}
      {spec.data ? <section className="space-y-3"><h3 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Datos</h3><SourceEditor node={node} definition={definition} params={params} onPatch={onPatch} disabled={disabled} /></section> : null}
      {spec.actions ? <section className="space-y-3"><h3 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Acciones</h3><ActionsEditor node={node} spec={spec} definition={definition} pages={pages} onPatch={onPatch} disabled={disabled} /></section> : null}
      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Visibilidad</h3>
        <div className="flex flex-wrap gap-3">{PAGE_DEVICES.map((device) => <CheckboxField key={device} label={DEVICE_LABEL[device]} checked={!visible.devices || visible.devices.includes(device)} disabled={disabled} onChange={(on) => { const current = visible.devices ?? [...PAGE_DEVICES]; const next = on ? [...new Set([...current, device])] : current.filter((d) => d !== device); onPatch({ visible: { devices: next.length === PAGE_DEVICES.length ? undefined : next.length ? next : current } }); }} />)}</div>
        <TextField label="Mostrar solo si (expresión)" placeholder="params.estado == 'activo'" value={visible.when ?? ""} disabled={disabled} onChange={(e) => onPatch({ visible: { when: e.target.value || undefined } })} />
        <p className="text-xs text-[hsl(var(--muted-foreground))]">Ocultar un componente no protege sus datos: el servidor siempre valida permisos.</p>
      </section>
    </div>
  );
}
