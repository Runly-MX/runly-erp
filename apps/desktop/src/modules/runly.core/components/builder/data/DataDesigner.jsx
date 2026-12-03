// Data Designer: the module's entities and their real relations on a pan/zoom canvas.
// Reuses the automation canvas gestures (useCanvasView + canvasLayout). Every control edits the
// same draft the list edits (addEntity / addField / updateField); node positions are presentation
// preferences (per browser, per module), never part of the definition.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState, cn } from "@runly/ui";
import { Database, Link2, List, Maximize, Minus, Plus, Wand2 } from "lucide-react";
import { useCanvasView } from "../canvas/useCanvasView";
import { edgePath, snap } from "../../../lib/canvasLayout";
import { addEntity, addField, updateField } from "../../../lib/builderHelpers";
import { diagramBounds, diagramEdges, freeSpot, placeNodes, routeEdges } from "../../../lib/dataDiagram";
import { clearPositions, loadPositions, savePositions } from "../../../lib/diagramPrefs";
import { EntityNode } from "./EntityNode";
import { NewEntityDialog, NewRelationDialog } from "./DataDialogs";

const Node = memo(EntityNode);

function Edges({ edges, selection }) {
  return (
    <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true">
      <defs>
        <marker id="dd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke" /></marker>
      </defs>
      {edges.map((edge) => {
        const active = selection.entity && (selection.entity === edge.from || selection.entity === edge.to) && (!selection.field || selection.entity !== edge.from || selection.field === edge.field);
        const d = edge.loop
          ? `M ${edge.start.x} ${edge.start.y} C ${edge.start.x + 64} ${edge.start.y}, ${edge.end.x + 64} ${edge.end.y}, ${edge.end.x} ${edge.end.y}`
          : edgePath(edge);
        const stroke = active ? "var(--builder-accent)" : "hsl(var(--muted-foreground) / 0.55)";
        return (
          <g key={edge.id} color={stroke}>
            <path d={d} fill="none" stroke={stroke} strokeWidth={active ? 2 : 1.5} markerEnd="url(#dd-arrow)" />
            <path data-no-pan data-edge={edge.id} d={d} fill="none" stroke="transparent" strokeWidth="14" className="pointer-events-auto cursor-pointer" />
            <text x={edge.start.x + (edge.out === "left" ? -12 : 8)} y={edge.start.y - 6} fontSize="13" fontWeight="700" fill={stroke}>N</text>
            <text x={edge.end.x + (edge.into === "left" ? -12 : 8)} y={edge.end.y - 6} fontSize="13" fontWeight="700" fill={stroke}>1</text>
          </g>
        );
      })}
    </svg>
  );
}

export function DataDesigner({ definition, onChange, readOnly, selection, onSelect, onShowList }) {
  const moduleKey = definition.key;
  const entities = definition.entities ?? [];
  const [saved, setSaved] = useState(() => loadPositions(moduleKey));
  const [drag, setDrag] = useState(null); // { id, x, y } while a node is being moved
  const [creating, setCreating] = useState(false);
  const [relating, setRelating] = useState(false);
  const dragRef = useRef(null);
  const swallowClick = useRef(false);
  const pendingReveal = useRef(null);
  const fromCanvas = useRef(false);
  // Selecting on the canvas must not move the canvas under the pointer; only outside selections (list, link) pan to the entity.
  const pick = (entity, field, options) => { fromCanvas.current = true; onSelect(entity, field, options); };

  const nodes = useMemo(() => {
    const placed = placeNodes(definition, saved, selection.entity);
    return drag ? placed.map((node) => (node.id === drag.id ? { ...node, x: drag.x, y: drag.y } : node)) : placed;
  }, [definition, saved, drag, selection.entity]);
  const edges = useMemo(() => routeEdges(diagramEdges(definition), nodes), [definition, nodes]);
  const bounds = useMemo(() => diagramBounds(nodes), [nodes]);
  const { view, animate, viewportRef, fit, zoomBy, reveal, bind } = useCanvasView({ bounds, fitKey: entities.length });

  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const persist = useCallback((next) => { setSaved(next); savePositions(moduleKey, next); }, [moduleKey]);

  // Opening view: the whole diagram while it is a manageable size (larger ones start from the automatic framing).
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (nodesRef.current.length <= 12) fit(false); });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entities.length]);

  // Bring the selected entity into view (deep link, creation, selection from the list).
  useEffect(() => {
    const target = pendingReveal.current;
    pendingReveal.current = null;
    if (!target && fromCanvas.current) { fromCanvas.current = false; return; }
    fromCanvas.current = false;
    const node = nodesRef.current.find((n) => n.id === (target ?? selection.entity));
    if (node) reveal({ x: node.x, y: node.y, width: node.width, height: node.height }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.entity, entities.length]);

  const headerProps = (node) => ({
    onPointerDown: (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      dragRef.current = { id: node.id, x: event.clientX, y: event.clientY, origin: { x: node.x, y: node.y }, moved: false };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event) => {
      const d = dragRef.current;
      if (!d || d.id !== node.id) return;
      const dx = event.clientX - d.x;
      const dy = event.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      setDrag({ id: d.id, x: snap(d.origin.x + dx / view.k), y: snap(d.origin.y + dy / view.k) });
    },
    onPointerUp: () => {
      const d = dragRef.current;
      dragRef.current = null;
      if (d?.moved) { swallowClick.current = true; setDrag((cur) => { if (cur) persist({ ...saved, [cur.id]: { x: cur.x, y: cur.y } }); return null; }); }
    },
    onPointerCancel: () => { dragRef.current = null; setDrag(null); },
    onClick: () => { if (swallowClick.current) { swallowClick.current = false; return; } pick(node.id, null); },
    onKeyDown: (event) => {
      const step = event.shiftKey ? 40 : 8;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      persist({ ...saved, [node.id]: { x: node.x + delta[0], y: node.y + delta[1] } });
    },
  });

  function createEntity(label) {
    const next = addEntity(definition, { label });
    const created = next.entities[next.entities.length - 1];
    persist({ ...saved, [created.key]: freeSpot(nodes) });
    onChange(next);
    pendingReveal.current = created.key;
    onSelect(created.key, null, { open: true });
  }

  function createRelation({ from, to, label }) {
    const withField = addField(definition, from, { label, type: "relation" });
    const fields = withField.entities.find((e) => e.key === from).fields;
    const created = fields[fields.length - 1];
    onChange(updateField(withField, from, created.key, { targetEntity: to }));
    onSelect(from, created.key, { open: true });
  }

  const selectedId = selection.entity;
  const edgeClick = (event) => {
    const id = event.target.closest?.("[data-edge]")?.getAttribute("data-edge");
    const edge = edges.find((e) => e.id === id);
    if (edge) pick(edge.from, edge.field, { open: true });
  };

  const tool = "h-8 w-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[hsl(var(--muted))]/30">
      <section
        ref={viewportRef}
        role="group"
        aria-label="Diagrama de entidades"
        data-testid="data-canvas"
        onScroll={(event) => { event.currentTarget.scrollLeft = 0; event.currentTarget.scrollTop = 0; }}
        onClick={edgeClick}
        className="relative min-h-0 flex-1 touch-none select-none overflow-hidden overscroll-contain"
        style={{ backgroundImage: "radial-gradient(circle, hsl(var(--muted-foreground) / 0.28) 1px, transparent 1.5px)", backgroundSize: `${24 * view.k}px ${24 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        {...bind}
      >
        <div className={cn("absolute left-0 top-0 origin-top-left", animate && "transition-transform duration-200 ease-out motion-reduce:transition-none")} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <Edges edges={edges} selection={selection} />
          {nodes.map((node) => (
            <Node
              key={node.id}
              node={node}
              selected={selectedId === node.id}
              selectedField={selectedId === node.id ? selection.field : null}
              readOnly={readOnly}
              onSelect={() => pick(node.id, null)}
              onSelectField={(fieldKey) => pick(node.id, fieldKey, { open: true })}
              onEditField={(fieldKey) => pick(node.id, fieldKey, { open: true, command: "edit" })}
              onAddField={() => pick(node.id, null, { open: true, command: "create" })}
              headerProps={headerProps(node)}
            />
          ))}
        </div>
        {!entities.length && (
          <div className="absolute inset-0 flex items-center justify-center p-6" data-no-pan>
            <EmptyState icon={Database} title="Sin entidades" description="Crea la primera entidad para empezar a diseñar los datos de la aplicación." action={!readOnly ? { label: "Nueva entidad", onClick: () => setCreating(true) } : undefined} />
          </div>
        )}
      </section>

      <div data-no-pan className="absolute left-3 top-3 z-20 flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1">
        {!readOnly && <Button type="button" size="sm" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Entidad</Button>}
        {!readOnly && <Button type="button" size="sm" variant="outline" disabled={!entities.length} onClick={() => setRelating(true)}><Link2 className="h-4 w-4" />Relación</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={onShowList}><List className="h-4 w-4" />Lista</Button>
      </div>
      <div data-no-pan className="absolute bottom-[calc(0.75rem+var(--sab))] left-3 z-20 flex items-center gap-0.5 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1">
        <Button type="button" size="icon" variant="ghost" className={tool} aria-label="Alejar" onClick={() => zoomBy(1 / 1.25)}><Minus className="h-4 w-4" /></Button>
        <span className="w-11 text-center text-xs tabular-nums text-[hsl(var(--muted-foreground))]" aria-live="polite">{Math.round(view.k * 100)}%</span>
        <Button type="button" size="icon" variant="ghost" className={tool} aria-label="Acercar" onClick={() => zoomBy(1.25)}><Plus className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" className={tool} aria-label="Ajustar al contenido" onClick={() => fit(true)}><Maximize className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" className={tool} aria-label="Ordenar automáticamente" title="Ordenar automáticamente" onClick={() => { clearPositions(moduleKey); setSaved({}); }}><Wand2 className="h-4 w-4" /></Button>
      </div>

      <NewEntityDialog open={creating} onOpenChange={setCreating} onCreate={createEntity} />
      <NewRelationDialog open={relating} onOpenChange={setRelating} entities={entities} initialFrom={selectedId} onCreate={createRelation} />
    </div>
  );
}
