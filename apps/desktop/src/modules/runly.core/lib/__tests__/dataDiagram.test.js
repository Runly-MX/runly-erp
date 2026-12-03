import test from "node:test";
import assert from "node:assert/strict";
import { autoLayout, diagramEdges, fieldFacts, freeSpot, placeNodes, routeEdges, nodeHeight, MAX_ROWS } from "../dataDiagram.js";

const def = {
  entities: [
    { key: "activo", fields: [{ key: "nombre", type: "text" }, { key: "ubicacion", type: "relation", targetEntity: "ubicacion" }, { key: "padre", type: "relation", targetEntity: "activo" }, { key: "ext", type: "relation", targetExternal: "contacts.contact" }], uniques: [{ fields: ["nombre"] }] },
    { key: "ubicacion", fields: [{ key: "nombre", type: "text" }] },
    { key: "orden", fields: [{ key: "activo", type: "relation", targetEntity: "activo", required: true }, { key: "total", type: "formula" }] },
  ],
};

test("edges come only from real relations between the module's entities", () => {
  const edges = diagramEdges(def);
  assert.deepEqual(edges.map((e) => e.id), ["activo.ubicacion", "activo.padre", "orden.activo"]);
  assert.equal(edges.find((e) => e.id === "activo.padre").self, true);
  assert.equal(edges.find((e) => e.id === "orden.activo").required, true);
});

test("field facts: computed, relation, external, unique", () => {
  assert.equal(fieldFacts(def.entities[2], def.entities[2].fields[1]).computed, true);
  assert.equal(fieldFacts(def.entities[0], def.entities[0].fields[3]).external, true);
  assert.equal(fieldFacts(def.entities[0], def.entities[0].fields[0]).unique, true);
});

test("auto layout puts targets to the left of the entities that point at them", () => {
  const at = autoLayout(def);
  assert.ok(at.ubicacion.x < at.activo.x && at.activo.x < at.orden.x);
});

test("saved positions win, new entities get the automatic spot", () => {
  const nodes = placeNodes(def, { activo: { x: 500, y: 40 } });
  assert.deepEqual([nodes[0].x, nodes[0].y], [500, 40]);
  assert.ok(Number.isFinite(nodes[2].x));
  assert.ok(freeSpot(nodes).x > Math.max(...nodes.map((n) => n.x)));
});

test("large modules use a compact grid; edges route for every pair, loops for self relations", () => {
  const big = { entities: Array.from({ length: 30 }, (_, i) => ({ key: `e${i}`, fields: i ? [{ key: "p", type: "relation", targetEntity: `e${i - 1}` }] : [] })) };
  const at = autoLayout(big);
  const xs = new Set(Object.values(at).map((p) => p.x));
  assert.ok(xs.size <= 8);
  const nodes = placeNodes(def);
  const routed = routeEdges(diagramEdges(def), nodes);
  assert.equal(routed.length, 3);
  assert.equal(routed.find((e) => e.self).loop, true);
  assert.ok(nodeHeight({ fields: Array(20).fill({}) }) > nodeHeight({ fields: Array(MAX_ROWS).fill({}) }));
});
