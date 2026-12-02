// Pure operations of the page designer over the declarative node tree (no React). Every function
// returns a new tree; the designer keeps the history. Nothing here knows how a node renders.
import { PAGE_COMPONENTS, PAGE_LIMITS } from "@runly/module-engine/browser";

export const MAX_HISTORY = 100;
const clone = (value) => JSON.parse(JSON.stringify(value));

export function findNode(nodes, id, parent = null) {
  for (const [index, node] of (nodes ?? []).entries()) {
    if (node.id === id) return { node, parent, index, siblings: nodes };
    const hit = findNode(node.children, id, node);
    if (hit) return hit;
  }
  return null;
}

export function allIds(nodes, into = new Set()) {
  for (const node of nodes ?? []) { into.add(node.id); allIds(node.children, into); }
  return into;
}

export function nextId(nodes, type) {
  const ids = allIds(nodes);
  for (let n = 1; ; n += 1) { const id = `${type}${n}`; if (!ids.has(id)) return id; }
}

const accepts = (parentType, type) => {
  const parent = PAGE_COMPONENTS[parentType];
  const child = PAGE_COMPONENTS[type];
  if (!parent || !child || parent.children === null) return false;
  if (child.parent && !child.parent.includes(parentType)) return false;
  return parent.children === "*" || parent.children.includes(type);
};

// Where a new node of `type` may go relative to the selection: inside it, or next to it, or at the root.
export function dropTarget(root, selectedId, type) {
  const hit = selectedId ? findNode(root, selectedId) : null;
  if (hit && accepts(hit.node.type, type)) return { parentId: hit.node.id, index: (hit.node.children ?? []).length };
  let cursor = hit;
  while (cursor) {
    if (cursor.parent && accepts(cursor.parent.type, type)) return { parentId: cursor.parent.id, index: cursor.index + 1 };
    cursor = cursor.parent ? findNode(root, cursor.parent.id) : null;
  }
  return PAGE_COMPONENTS[type]?.parent ? null : { parentId: null, index: root.length };
}

function defaultsFor(type, entityKey) {
  const entitySource = entityKey ? { entity: entityKey } : { entity: "" };
  switch (type) {
    case "heading": return { props: { text: "Título", level: 2 } };
    case "text": return { props: { text: "Texto" } };
    case "section": return { props: { title: "Sección" }, children: [] };
    case "row": return { children: [] };
    case "column": return { props: { span: { base: 12, md: 6 } }, children: [] };
    case "grid": return { props: { columns: { base: 1, md: 2 } }, children: [] };
    case "tabs": return { children: [] };
    case "tab": return { props: { label: "Pestaña" }, children: [] };
    case "accordion": return { children: [] };
    case "accordionItem": return { props: { label: "Panel" }, children: [] };
    case "card": return { props: { title: "Tarjeta" }, children: [] };
    case "container": return { children: [] };
    case "stat": return { props: { label: "Total" }, source: { ...entitySource, aggregate: "count" } };
    case "chart": return { props: { title: "Gráfico", chart: "bar" }, source: { ...entitySource, aggregate: "count", groupBy: "" } };
    case "recordList": return { props: { title: "Registros", titleField: "" }, source: { ...entitySource, limit: 5 } };
    case "recordTable": return { props: { columns: [] }, source: { ...entitySource, pageSize: 10 } };
    case "recordDetail": return { props: { fields: [] }, source: { ...entitySource, recordParam: "" } };
    case "form": return { props: { mode: "create" }, source: entitySource };
    case "actionButton": return { props: { label: "Acción" }, actions: { type: "openForm", entity: entityKey ?? "" } };
    default: return {};
  }
}

// Fresh node with a unique id, ready to insert. Containers that need fixed children get them.
export function createNode(root, type, entityKey) {
  const base = defaultsFor(type, entityKey);
  const node = { id: nextId(root, type), type, ...base };
  if (type === "tabs") node.children = [{ id: nextId([...root, node], "tab"), type: "tab", props: { label: "General" }, children: [] }];
  if (type === "accordion") node.children = [{ id: nextId([...root, node], "accordionItem"), type: "accordionItem", props: { label: "Panel" }, children: [] }];
  if (type === "row") node.children = [0, 1].map((i) => ({ id: nextId([...root, node], `col${i}`), type: "column", props: { span: { base: 12, md: 6 } }, children: [] }));
  return node;
}

const mutate = (root, fn) => { const next = clone(root); fn(next); return next; };

export function insertNode(root, node, parentId, index) {
  if (countNodes(root) + countNodes([node]) > PAGE_LIMITS.maxNodes) return root;
  return mutate(root, (tree) => {
    const target = parentId ? findNode(tree, parentId)?.node : null;
    const list = target ? (target.children ??= []) : tree;
    list.splice(Math.min(index ?? list.length, list.length), 0, clone(node));
  });
}

export function removeNode(root, id) {
  return mutate(root, (tree) => { const hit = findNode(tree, id); if (hit) hit.siblings.splice(hit.index, 1); });
}

export function updateNode(root, id, patch) {
  return mutate(root, (tree) => { const hit = findNode(tree, id); if (hit) Object.assign(hit.node, typeof patch === "function" ? patch(hit.node) : patch); });
}

// Props/source/actions/visible patches are merged by key; `undefined` removes a key.
export function patchNode(root, id, { props, source, actions, visible }) {
  const merge = (current, change) => { const out = { ...(current ?? {}), ...change }; for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]; return Object.keys(out).length ? out : undefined; };
  return updateNode(root, id, (node) => ({
    ...(props ? { props: merge(node.props, props) } : {}),
    ...(source ? { source: merge(node.source, source) } : {}),
    ...(visible ? { visible: merge(node.visible, visible) } : {}),
    ...(actions !== undefined ? { actions } : {}),
  }));
}

export function moveNode(root, id, parentId, index) {
  const hit = findNode(root, id);
  if (!hit) return root;
  if (parentId === id || (parentId && findNode(hit.node.children, parentId))) return root;
  const target = parentId ? findNode(root, parentId)?.node : null;
  if (parentId && !accepts(target.type, hit.node.type)) return root;
  if (!parentId && PAGE_COMPONENTS[hit.node.type]?.parent) return root;
  return mutate(root, (tree) => {
    const source = findNode(tree, id);
    const [node] = source.siblings.splice(source.index, 1);
    const dest = parentId ? (findNode(tree, parentId).node.children ??= []) : tree;
    let at = index ?? dest.length;
    if (dest === source.siblings && source.index < at) at -= 1;
    dest.splice(Math.max(0, Math.min(at, dest.length)), 0, node);
  });
}

// One step up/down among the siblings.
export function shiftNode(root, id, delta) {
  const hit = findNode(root, id);
  if (!hit) return root;
  const to = hit.index + delta;
  if (to < 0 || to >= hit.siblings.length) return root;
  return moveNode(root, id, hit.parent?.id ?? null, delta > 0 ? to + 1 : to);
}

function reId(node, taken) {
  const fresh = (type) => { for (let n = 1; ; n += 1) { const id = `${type}${n}`; if (!taken.has(id)) { taken.add(id); return id; } } };
  const copy = clone(node);
  const walk = (item) => { item.id = fresh(item.type); (item.children ?? []).forEach(walk); };
  walk(copy);
  return copy;
}

// Fresh ids for a copied subtree (copy/paste within or across pages).
export function cloneSubtree(root, node) { return reId(node, allIds(root)); }

export function acceptsChild(parentType, type) { return accepts(parentType, type); }

// Paste a copied node: next to / inside the selection where its parent accepts it, else the root.
export function pasteNode(root, snapshot, selectedId) {
  if (!snapshot?.type || !PAGE_COMPONENTS[snapshot.type]) return { root, id: null };
  const target = dropTarget(root, selectedId, snapshot.type);
  if (!target) return { root, id: null };
  const copy = cloneSubtree(root, snapshot);
  const next = insertNode(root, copy, target.parentId, target.index);
  return { root: next, id: next === root ? null : copy.id };
}

// Wrap sibling nodes into a new container (section by default), keeping their order and the layout rules.
export function wrapNodes(root, ids, type = "section") {
  const hits = ids.map((id) => findNode(root, id)).filter(Boolean);
  if (hits.length < 1 || hits.length !== ids.length) return { root, id: null };
  const parentId = hits[0].parent?.id ?? null;
  if (hits.some((hit) => (hit.parent?.id ?? null) !== parentId)) return { root, id: null };
  const parentType = hits[0].parent?.type ?? null;
  if (parentType && !accepts(parentType, type)) return { root, id: null };
  if (PAGE_COMPONENTS[type]?.parent && !PAGE_COMPONENTS[type].parent.includes(parentType)) return { root, id: null };
  if (hits.some((hit) => !accepts(type, hit.node.type))) return { root, id: null };
  const ordered = hits.sort((a, b) => a.index - b.index);
  const wrapper = { ...createNode(root, type), children: ordered.map((hit) => clone(hit.node)) };
  let next = root;
  for (const hit of [...ordered].reverse()) next = removeNode(next, hit.node.id);
  next = insertNode(next, wrapper, parentId, ordered[0].index);
  return { root: next, id: wrapper.id };
}

export function duplicateNode(root, id) {
  const hit = findNode(root, id);
  if (!hit) return { root, id: null };
  const copy = reId(hit.node, allIds(root));
  return { root: insertNode(root, copy, hit.parent?.id ?? null, hit.index + 1), id: copy.id };
}

export function countNodes(nodes) { return (nodes ?? []).reduce((total, node) => total + 1 + countNodes(node.children), 0); }

// Undo/redo over whole trees; consecutive edits of the same `merge` key (typing in one field) collapse.
export function createHistory(initial) { return { past: [], present: initial, future: [], mergeKey: null }; }
export function pushHistory(history, next, mergeKey = null) {
  if (next === history.present) return history;
  const collapse = mergeKey && history.mergeKey === mergeKey && history.past.length;
  return { past: collapse ? history.past : [...history.past, history.present].slice(-MAX_HISTORY), present: next, future: [], mergeKey };
}
export const undoHistory = (h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past.at(-1), future: [h.present, ...h.future], mergeKey: null } : h);
export const redoHistory = (h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), mergeKey: null } : h);

// Rows the preview shows without touching real data: shaped by the node, never by company records.
export function syntheticPageData(root, entities) {
  const data = {};
  const sample = (field, i) => {
    const type = entities.find((e) => e.key === field.__entity)?.fields?.find((f) => f.key === field.key)?.type;
    if (["number", "decimal"].includes(type)) return (i + 1) * 12.5;
    if (type === "boolean") return i % 2 === 0;
    if (["date", "datetime"].includes(type)) return `2026-0${(i % 9) + 1}-1${i}`;
    return `${field.key} ${i + 1}`;
  };
  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      const spec = PAGE_COMPONENTS[node.type];
      if (spec?.data) {
        const fields = (list) => (list ?? []).map((key) => ({ key, __entity: node.source?.entity }));
        const row = (i, keys) => Object.fromEntries([["id", `demo-${i}`], ...fields(keys).map((f) => [f.key, sample(f, i)])]);
        let result;
        if (node.type === "stat") result = { kind: "value", value: 42 };
        else if (node.type === "chart") result = { kind: "series", rows: ["A", "B", "C", "D"].map((label, i) => ({ label, value: (i + 2) * 7 })) };
        else if (node.type === "recordList") result = { kind: "records", rows: [0, 1, 2].map((i) => ({ id: `demo-${i}`, [node.props?.titleField || "id"]: `Registro ${i + 1}`, ...(node.props?.subtitleField ? { [node.props.subtitleField]: "Detalle" } : {}) })) };
        else if (node.type === "recordTable") result = { kind: "records", rows: [0, 1, 2, 3].map((i) => row(i, node.props?.columns)), total: 4, page: 1, pageSize: node.source?.pageSize ?? 10 };
        else if (node.type === "recordDetail") result = { kind: "records", rows: [row(0, node.props?.fields)], total: 1, page: 1, pageSize: 1 };
        else result = { kind: "none" };
        data[node.id] = { status: "success", data: result };
      }
      walk(node.children);
    }
  };
  walk(root);
  return data;
}
