import { Button, SortableList } from "@runly/ui";
import { ArrowDown, ArrowUp, Copy, GripVertical, Lock, Trash2 } from "lucide-react";
import { BLOCKS } from "@runly/local-identity";
import { CONDITION_LABELS, VALUE_LABELS, blockLabel } from "./designerShared.js";

function summary(b) {
  const p = b.props ?? {};
  const bits = [];
  if (b.type === "text" && p.text) bits.push(`"${p.text.length > 40 ? `${p.text.slice(0, 40)}...` : p.text}"`);
  if (p.align && p.align !== "C") bits.push(VALUE_LABELS[p.align]);
  if (p.size === "T") bits.push("Doble altura");
  if (p.showSku) bits.push("Con SKU");
  if (p.breakdown) bits.push("Desglose por tasa");
  if (b.type === "separator") bits.push(`"${(p.char ?? "-").repeat(6)}"`);
  if (b.type === "spacer") bits.push(`${p.lines ?? 1} línea(s)`);
  if (b.type === "qr") bits.push(VALUE_LABELS[p.content ?? "FOLIO"]);
  if (b.when && b.when !== "ALWAYS") bits.push(CONDITION_LABELS[b.when]);
  return bits.join(" · ");
}

// The document: blocks top to bottom, reorderable with the pointer (grip) or the keyboard (grip + space + arrows, or
// the arrow buttons). The selected row is a flat fill. Protected blocks cannot be duplicated or deleted.
export default function BlockList({ blocks, selected, disabled, errors, onSelect, onReorder, onRemove, onDuplicate, onMove, onInspect }) {
  return (
    <div role="list" aria-label="Bloques del documento" className="space-y-1">
      <SortableList items={blocks} disabled={disabled} onReorder={onReorder} labelOf={(b) => blockLabel(b.type)}
        renderItem={(b, { dragHandleProps, isDragging, index }) => {
          const active = b.id === selected;
          const prot = BLOCKS[b.type]?.protected;
          const bad = errors.some((e) => e.block === index);
          return (
            <div role="listitem" className={`group flex items-center gap-1 rounded-md border px-1 py-1 text-sm ${active ? "border-transparent bg-[hsl(var(--accent))]" : "border-[hsl(var(--border))] bg-[hsl(var(--background))]"} ${isDragging ? "shadow-md" : ""} ${bad ? "border-[hsl(var(--destructive))]" : ""}`}>
              {dragHandleProps ? <button type="button" {...dragHandleProps} aria-label={`Mover ${blockLabel(b.type)}`} className="cursor-grab rounded-md p-1 text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"><GripVertical className="h-4 w-4" aria-hidden="true" /></button> : <span className="w-6" />}
              <button type="button" onClick={() => onSelect(b.id)} onDoubleClick={onInspect} aria-pressed={active} className="flex min-w-0 flex-1 flex-col rounded-md px-1 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
                <span className="flex items-center gap-1.5 font-medium">{blockLabel(b.type)}{prot && <Lock className="h-3 w-3 text-[hsl(var(--muted-foreground))]" aria-label="protegido" />}</span>
                {summary(b) && <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">{summary(b)}</span>}
              </button>
              {!disabled && (
                <div className={`flex shrink-0 items-center ${active ? "" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"}`}>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Subir" disabled={index === 0} onClick={() => onMove(b, -1)}><ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Bajar" disabled={index === blocks.length - 1} onClick={() => onMove(b, 1)}><ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                  {!prot && <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Duplicar" onClick={() => onDuplicate(b)}><Copy className="h-3.5 w-3.5" aria-hidden="true" /></Button>}
                  {!prot && <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Eliminar" onClick={() => onRemove(b)}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></Button>}
                </div>
              )}
            </div>
          );
        }} />
    </div>
  );
}
