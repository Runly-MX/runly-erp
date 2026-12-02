// Drag and drop for the page designer (@dnd-kit/core, already used by Runly UI). The structured tree stays the
// source of truth: a drop only produces (parentId, index); the pure operations in pageDesignerState decide
// whether it is legal (child types, no cycles). Every drag action also has a button / keyboard alternative.
import { createContext, useContext, useState } from "react";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { PAGE_COMPONENTS } from "@runly/module-engine/browser";
import { findNode } from "../../../lib/pageDesignerState";

const Ctx = createContext(null);

// Where a drop id points to: { parentId, index } in the current tree, or null.
export function resolveDrop(root, overId) {
  const [kind, id] = String(overId ?? "").split(":");
  if (kind === "end") return { parentId: id === "root" ? null : id, index: id === "root" ? root.length : (findNode(root, id)?.node.children ?? []).length };
  const hit = findNode(root, id);
  if (!hit) return null;
  if (kind === "inside") return { parentId: hit.node.id, index: (hit.node.children ?? []).length };
  if (kind === "before") return { parentId: hit.parent?.id ?? null, index: hit.index };
  if (kind === "after") return { parentId: hit.parent?.id ?? null, index: hit.index + 1 };
  return null;
}

export function DesignerDnd({ root, disabled, onDropNew, onMove, children }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const [active, setActive] = useState(null);
  const label = active?.startsWith("palette:") ? PAGE_COMPONENTS[active.slice(8)]?.label : PAGE_COMPONENTS[findNode(root, active?.slice(5))?.node.type]?.label;
  const end = ({ active: a, over }) => {
    setActive(null);
    if (!over || disabled) return;
    const target = resolveDrop(root, over.id);
    if (!target) return;
    const id = String(a.id);
    if (id.startsWith("palette:")) onDropNew(id.slice(8), target);
    else if (id.startsWith("node:")) onMove(id.slice(5), target);
  };
  return (
    <Ctx.Provider value={{ disabled, dragging: Boolean(active) }}>
      <DndContext sensors={sensors} onDragStart={({ active: a }) => setActive(String(a.id))} onDragCancel={() => setActive(null)} onDragEnd={end}>
        {children}
        <DragOverlay dropAnimation={null}>{active ? <div className="rounded-md border border-[hsl(var(--primary))] bg-[hsl(var(--background))] px-3 py-1.5 text-sm shadow-md">{label ?? "Componente"}</div> : null}</DragOverlay>
      </DndContext>
    </Ctx.Provider>
  );
}

export function PaletteItem({ type, label, disabled, onAdd }) {
  const ctx = useContext(Ctx);
  const drag = useDraggable({ id: `palette:${type}`, disabled: ctx?.disabled || disabled });
  return (
    <button ref={drag.setNodeRef} type="button" {...drag.attributes} {...drag.listeners} disabled={disabled} onClick={onAdd} title={`Insertar ${label} (o arrástralo al árbol)`}
      className={`flex w-full touch-none items-center gap-1.5 rounded-md border border-[hsl(var(--border))] px-2 py-2 text-left text-sm hover:bg-[hsl(var(--accent))] disabled:opacity-50 ${drag.isDragging ? "opacity-50" : ""}`}>
      <GripVertical className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />{label}
    </button>
  );
}

function DropLine({ id }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} aria-hidden="true" className={`mx-1 rounded-full transition-all ${isOver ? "h-1.5 bg-[hsl(var(--primary))]" : "h-1 bg-transparent"}`} />;
}

function Row({ node, depth, selectedIds, onSelect }) {
  const ctx = useContext(Ctx);
  const drag = useDraggable({ id: `node:${node.id}`, disabled: ctx?.disabled });
  const inside = useDroppable({ id: `inside:${node.id}` });
  const selected = selectedIds.has(node.id);
  const container = PAGE_COMPONENTS[node.type]?.children !== null;
  return (
    <li>
      <DropLine id={`before:${node.id}`} />
      <div ref={inside.setNodeRef} className={`rounded-md ${inside.isOver && container ? "ring-2 ring-[hsl(var(--primary))]" : ""}`}>
        <button ref={drag.setNodeRef} type="button" {...drag.attributes} {...drag.listeners} aria-pressed={selected}
          onClick={(event) => onSelect(node.id, { toggle: event.ctrlKey || event.metaKey || event.shiftKey })} style={{ paddingLeft: 6 + depth * 14 }}
          className={`flex w-full touch-none items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-sm ${selected ? "bg-[hsl(var(--accent))] font-medium" : "hover:bg-[hsl(var(--accent))]/60"} ${drag.isDragging ? "opacity-40" : ""}`}>
          <GripVertical className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
          <span className="truncate">{PAGE_COMPONENTS[node.type]?.label ?? node.type}</span><span className="truncate text-xs text-[hsl(var(--muted-foreground))]">{node.id}</span>
        </button>
      </div>
      {node.children?.length ? <TreeList nodes={node.children} depth={depth + 1} selectedIds={selectedIds} onSelect={onSelect} /> : null}
    </li>
  );
}

export function TreeList({ nodes, depth = 0, selectedIds, onSelect, root = false }) {
  return (
    <ul className="space-y-0">
      {nodes.map((node) => <Row key={node.id} node={node} depth={depth} selectedIds={selectedIds} onSelect={onSelect} />)}
      {root ? <li><DropLine id="end:root" /></li> : null}
    </ul>
  );
}
