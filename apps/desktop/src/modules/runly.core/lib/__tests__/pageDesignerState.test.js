import test from "node:test";
import assert from "node:assert/strict";
import { validatePageSchema } from "@runly/module-engine/browser";
import { createHistory, createNode, dropTarget, duplicateNode, findNode, insertNode, moveNode, patchNode, pushHistory, redoHistory, removeNode, shiftNode, syntheticPageData, undoHistory } from "../pageDesignerState.js";

const build = () => {
  let root = [];
  const row = createNode(root, "row");
  root = insertNode(root, row, null, 0);
  const stat = createNode(root, "stat", "asset");
  const target = dropTarget(root, row.children[0].id, "stat");
  root = insertNode(root, stat, target.parentId, target.index);
  return { root, row, stat };
};

test("nodes get unique ids and go where their parent accepts them", () => {
  const { root, row, stat } = build();
  assert.equal(findNode(root, stat.id).parent.id, row.children[0].id);
  assert.equal(dropTarget(root, null, "column"), null);
  assert.equal(dropTarget(root, row.children[0].id, "column").parentId, row.id);
  assert.notEqual(createNode(root, "stat").id, stat.id);
});

test("move, shift, duplicate and remove keep the tree valid and never nest a node in itself", () => {
  let { root, row, stat } = build();
  const [left, right] = row.children;
  root = moveNode(root, stat.id, right.id, 0);
  assert.equal(findNode(root, stat.id).parent.id, right.id);
  assert.equal(moveNode(root, row.id, left.id, 0), root, "a row cannot move into its own column");
  assert.equal(moveNode(root, stat.id, null, 0).length, 2, "nodes that need a parent cannot go to the root... stat can");
  root = shiftNode(root, right.id, -1);
  assert.equal(findNode(root, row.id).node.children[0].id, right.id);
  const dup = duplicateNode(root, row.id);
  assert.equal(dup.root.length, 2);
  assert.equal(new Set(JSON.stringify(dup.root).match(/"id":"[^"]+"/g)).size, JSON.stringify(dup.root).match(/"id":"[^"]+"/g).length);
  assert.equal(removeNode(dup.root, dup.id).length, 1);
});

test("patches merge, undefined removes, and history collapses typing then undoes", () => {
  let { root, stat } = build();
  root = patchNode(root, stat.id, { props: { label: "A", format: "currency" } });
  root = patchNode(root, stat.id, { props: { format: undefined } });
  assert.deepEqual(findNode(root, stat.id).node.props, { label: "A" });
  let history = createHistory([]);
  history = pushHistory(history, root, "label");
  history = pushHistory(history, patchNode(root, stat.id, { props: { label: "AB" } }), "label");
  assert.equal(history.past.length, 1);
  assert.deepEqual(undoHistory(history).present, []);
  assert.equal(findNode(redoHistory(undoHistory(history)).present, stat.id).node.props.label, "AB");
});

test("a page built by the designer ops validates; synthetic preview data covers every data node", () => {
  let { root, stat } = build();
  root = patchNode(root, stat.id, { source: { entity: "asset" } });
  const table = createNode(root, "recordTable", "asset");
  root = insertNode(root, { ...table, props: { columns: ["name"] } }, null, 1);
  const page = { title: "P", path: "/app/m/custom.assets/p", root };
  assert.deepEqual(validatePageSchema(page).errors, []);
  const data = syntheticPageData(root, [{ key: "asset", fields: [{ key: "name", type: "text" }] }]);
  assert.equal(data[stat.id].data.value, 42);
  assert.equal(data[table.id].data.rows.length, 4);
});

import { cloneSubtree, pasteNode, wrapNodes, acceptsChild } from "../pageDesignerState.js";

test("copy/paste gives a subtree fresh ids and lands where its parent accepts it, also in another page", () => {
  let { root, row } = build();
  const copied = JSON.parse(JSON.stringify(findNode(root, row.id).node));
  const other = [];
  const pasted = pasteNode(other, copied, null);
  assert.equal(pasted.root.length, 1);
  const ids = JSON.stringify(pasted.root).match(/"id":"[^"]+"/g);
  assert.equal(new Set(ids).size, ids.length);
  const again = pasteNode(root, copied, row.children[0].id);
  assert.equal(again.root.length >= 1, true);
  assert.notEqual(cloneSubtree(root, copied).id, copied.id);
  assert.equal(pasteNode(root, { id: "x", type: "column" }, null).id, null, "a column cannot be pasted at the root");
});

test("grouping wraps same-parent siblings in order and refuses mixed parents or illegal wrappers", () => {
  let root = [];
  for (const type of ["heading", "text", "separator"]) root = insertNode(root, createNode(root, type), null, root.length);
  const ids = root.map((n) => n.id);
  const grouped = wrapNodes(root, [ids[0], ids[1]], "section");
  assert.equal(grouped.root.length, 2);
  assert.deepEqual(findNode(grouped.root, grouped.id).node.children.map((n) => n.id), [ids[0], ids[1]]);
  assert.equal(wrapNodes(grouped.root, [ids[2], ids[0]], "section").id, null, "different parents");
  assert.equal(wrapNodes(root, [ids[0]], "column").id, null, "a column needs a row");
  assert.equal(acceptsChild("tabs", "tab"), true);
  assert.equal(acceptsChild("tabs", "heading"), false);
});
