// Ordered columns of the list: format, reorder (drag, or Space and arrows on the handle), remove and add.
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SelectField } from "@runly/ui";
import { GripVertical, Plus, X } from "lucide-react";
import { LIST_MAX_COLUMNS, listFormatOptions } from "@runly/module-compiler/browser";
import { DEFAULT_FIELD_ICON, FIELD_TYPE_ICONS } from "../../../lib/builderFieldIcons";
import { isColumnField } from "../../../lib/listHelpers";

const FORMAT_LABELS = { currency: "Moneda", number: "Número", date: "Fecha", datetime: "Fecha y hora" };
const TOUCH = "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

function ColumnRow({ column, field, total, readOnly, onRemove, onFormat }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: column.field, disabled: readOnly });
  const Icon = FIELD_TYPE_ICONS[field.type] ?? DEFAULT_FIELD_ICON;
  const formats = listFormatOptions(field);
  const label = field.label || field.key;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className="flex items-center gap-1.5 py-0.5">
      {!readOnly && (
        <button type="button" {...attributes} {...listeners} aria-label={`Arrastrar ${label}`} className="shrink-0 cursor-grab touch-none rounded-md p-1 [@media(pointer:coarse)]:p-3 text-[hsl(var(--muted-foreground))]">
          <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      <Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      {formats.length > 0 && (
        <div className="w-32 shrink-0">
          <SelectField aria-label={`Formato de ${label}`} options={formats.map((value) => ({ value, label: FORMAT_LABELS[value] }))} value={column.format ?? formats[0]} disabled={readOnly} onValueChange={onFormat} />
        </div>
      )}
      {!readOnly && (
        <span className="flex shrink-0">
          {/* Without columns the compiler picks its own, so the last one stays. */}
          <Button type="button" size="icon" variant="ghost" className={`h-7 w-7 ${TOUCH}`} aria-label={`Quitar ${label}`} disabled={total === 1} onClick={onRemove}><X className="h-3.5 w-3.5" /></Button>
        </span>
      )}
    </li>
  );
}

export function ListColumnsEditor({ fields, columns, readOnly, onChange }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const keys = columns.map((column) => column.field);
  const remaining = fields.filter((field) => isColumnField(field) && !keys.includes(field.key));

  return (
    <div className="space-y-2">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) onChange(arrayMove(columns, keys.indexOf(active.id), keys.indexOf(over.id)));
      }}>
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          <ul>
            {columns.map((column) => (
              <ColumnRow key={column.field} column={column} field={byKey.get(column.field)} total={columns.length} readOnly={readOnly}
                onRemove={() => onChange(columns.filter((item) => item.field !== column.field))}
                onFormat={(format) => onChange(columns.map((item) => (item.field === column.field ? { ...item, format } : item)))} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {!readOnly && remaining.length > 0 && columns.length < LIST_MAX_COLUMNS && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline"><Plus className="h-3.5 w-3.5" />Agregar columna</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
            {remaining.map((field) => {
              const Icon = FIELD_TYPE_ICONS[field.type] ?? DEFAULT_FIELD_ICON;
              return (
                <DropdownMenuItem key={field.key} onSelect={() => onChange([...columns, { field: field.key }])}>
                  <Icon className="mr-2 h-4 w-4" aria-hidden="true" />{field.label || field.key}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
