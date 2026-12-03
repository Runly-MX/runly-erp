// Data Designer geometry (pure, unit tested): entity nodes, real relations as edges and a
// deterministic first layout. Only what RME3 declares is drawn: a `relation` field points to
// ONE record of its target (many records of the source -> one of the target), so every edge is
// "muchos a uno"; nothing else (no inferred N:M, no invented cardinalities).
// Positions are presentation only: they live in local preferences, never in the definition.
import { connect } from "./canvasLayout.js";

export const NODE_W = 248;
export const HEAD_H = 46;
export const ROW_H = 26;
export const MAX_ROWS = 8;
export const FOOT_H = 28;
const GAP_X = 120;
const GAP_Y = 56;

// The selected entity shows every field (so a new field is never hidden behind "+N más").
export const nodeHeight = (entity, expanded = false) => {
  const total = entity.fields?.length ?? 0;
  const shown = expanded ? total : Math.min(total, MAX_ROWS);
  return HEAD_H + Math.max(1, shown) * ROW_H + (!expanded && total > MAX_ROWS ? FOOT_H : 0) + 8;
};

// Which relation edges exist between the module's own entities.
export function diagramEdges(definition) {
  const keys = new Set((definition.entities ?? []).map((entity) => entity.key));
  const edges = [];
  for (const entity of definition.entities ?? []) {
    (entity.fields ?? []).forEach((field, index) => {
      if (field.type !== "relation" || !field.targetEntity || !keys.has(field.targetEntity)) return;
      edges.push({ id: `${entity.key}.${field.key}`, from: entity.key, to: field.targetEntity, field: field.key, label: field.label, index, required: Boolean(field.required), self: field.targetEntity === entity.key });
    });
  }
  return edges;
}

// Presentation facts about one field (what the node row shows).
export function fieldFacts(entity, field) {
  const inUnique = (entity.uniques ?? []).some((unique) => unique.fields?.includes(field.key));
  return {
    computed: field.type === "formula" || field.type === "rollup",
    relation: field.type === "relation",
    external: field.type === "relation" && Boolean(field.targetExternal),
    unique: inUnique,
    required: Boolean(field.required),
  };
}

// First layout: columns by dependency depth (targets to the left of what points at them);
// large or deep modules fall back to a compact grid so nothing runs off to the side.
export function autoLayout(definition) {
  const entities = definition.entities ?? [];
  const edges = diagramEdges(definition).filter((edge) => !edge.self);
  const depth = new Map();
  const visit = (key, trail) => {
    if (depth.has(key)) return depth.get(key);
    if (trail.has(key)) return 0;
    trail.add(key);
    const level = edges.filter((edge) => edge.from === key).reduce((max, edge) => Math.max(max, visit(edge.to, trail) + 1), 0);
    trail.delete(key);
    depth.set(key, level);
    return level;
  };
  entities.forEach((entity) => visit(entity.key, new Set()));
  const levels = Math.max(0, ...depth.values()) + 1;
  const ordered = [...entities].sort((a, b) => depth.get(a.key) - depth.get(b.key));
  const positions = {};
  if (levels <= 5 && entities.length <= 12) {
    const columnY = new Map();
    for (const entity of ordered) {
      const column = depth.get(entity.key);
      const y = columnY.get(column) ?? 0;
      positions[entity.key] = { x: column * (NODE_W + GAP_X), y };
      columnY.set(column, y + nodeHeight(entity) + GAP_Y);
    }
  } else {
    const columns = Math.max(2, Math.ceil(Math.sqrt(entities.length * 1.4)));
    const rowY = [];
    ordered.forEach((entity, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      rowY[row] = Math.max(rowY[row] ?? 0, nodeHeight(entity));
      const y = rowY.slice(0, row).reduce((sum, h) => sum + h + GAP_Y, 0);
      positions[entity.key] = { x: column * (NODE_W + GAP_X), y };
    });
  }
  return positions;
}

// Saved positions win; entities without one (new, or from another browser) take the automatic spot.
export function placeNodes(definition, saved = {}, expandedKey = null) {
  const auto = autoLayout(definition);
  return (definition.entities ?? []).map((entity) => {
    const at = saved[entity.key] ?? auto[entity.key] ?? { x: 0, y: 0 };
    const expanded = entity.key === expandedKey;
    return { id: entity.key, entity, expanded, x: at.x, y: at.y, width: NODE_W, height: nodeHeight(entity, expanded) };
  });
}

export function diagramBounds(nodes, pad = 32) {
  if (!nodes.length) return { x: 0, y: 0, width: NODE_W, height: 240 };
  const left = Math.min(...nodes.map((n) => n.x));
  const top = Math.min(...nodes.map((n) => n.y));
  const right = Math.max(...nodes.map((n) => n.x + n.width));
  const bottom = Math.max(...nodes.map((n) => n.y + n.height));
  return { x: left - pad, y: top - pad, width: right - left + pad * 2, height: bottom - top + pad * 2 };
}

// Free spot for a new entity: right of everything, aligned with the top.
export function freeSpot(nodes) {
  if (!nodes.length) return { x: 0, y: 0 };
  return { x: Math.max(...nodes.map((n) => n.x + n.width)) + GAP_X, y: Math.min(...nodes.map((n) => n.y)) };
}

// Geometry of every edge for the current node positions. The line leaves the row of the
// relation field (or the footer when the field is hidden behind "+N más").
export function routeEdges(edges, nodes) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return [];
    if (edge.self) {
      const y = from.y + HEAD_H + Math.min(edge.index, from.expanded ? Infinity : MAX_ROWS) * ROW_H + ROW_H / 2;
      const start = { x: from.x + from.width, y };
      const end = { x: from.x + from.width, y: from.y + HEAD_H / 2 };
      return [{ ...edge, loop: true, out: "right", into: "right", start, end, label: { x: start.x + 36, y: (start.y + end.y) / 2 } }];
    }
    const link = connect(from, to);
    let { start } = link;
    if (link.out === "left" || link.out === "right") {
      const row = edge.index < (from.expanded ? Infinity : MAX_ROWS) ? HEAD_H + edge.index * ROW_H + ROW_H / 2 : from.height - FOOT_H / 2 - 4;
      start = { x: start.x, y: from.y + row };
    }
    return [{ ...edge, out: link.out, into: link.into, start, end: link.end }];
  });
}
