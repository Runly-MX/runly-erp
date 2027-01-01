// Pure helpers for a folder tree: items are flat [{ id, parentId, name, count? }].
export const FOLDER_NONE = '__none__'
// Filter value of the "all" entry (no folder filter).
export const TREE_ALL = ''

// Flat items -> sorted forest with `children` and `depth`.
// A folder whose parent is not in the list (not visible to the user) becomes a root.
export function buildFolderTree(items = []) {
  const ids = new Set(items.map((a) => a.id))
  const byParent = new Map()
  for (const item of items) {
    const key = item.parentId && ids.has(item.parentId) ? item.parentId : null
    byParent.set(key, [...(byParent.get(key) ?? []), item])
  }
  const build = (parentId, depth) => (byParent.get(parentId) ?? [])
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .map((item) => ({ ...item, depth, children: build(item.id, depth + 1) }))
  return build(null, 0)
}

// Depth-first flat list (parents before children) for tables and pickers.
export function flattenFolderTree(tree) {
  return tree.flatMap((node) => [node, ...flattenFolderTree(node.children)])
}

// "Padre / Hijo" label.
export function folderPathLabel(items, id) {
  const byId = new Map(items.map((a) => [a.id, a]))
  const parts = []
  const seen = new Set()
  for (let cur = byId.get(id); cur && !seen.has(cur.id); cur = byId.get(cur.parentId)) {
    seen.add(cur.id)
    parts.unshift(cur.name)
  }
  return parts.join(' / ')
}

// Flat list of the rows currently visible: all, the optional "none" entry, then the folders
// whose ancestors are all expanded. `value` is the filter value the row sets. `noneValue` null omits the "none" row.
// Folder rows also carry what the tree guide lines need:
//  - isLast: no later sibling, so the elbow stops at the row.
//  - guides: one boolean per indent column (length === depth). The last column
//    is the row's own elbow (true = the vertical line continues below it); the
//    others tell whether an ancestor's vertical line passes through this row.
export function visibleTreeRows(tree, expanded, noneValue = FOLDER_NONE) {
  const shortcut = { depth: 0, parentValue: null, hasChildren: false, isExpanded: false, isLast: true, guides: [] }
  const rows = [
    { ...shortcut, value: TREE_ALL, kind: 'all' },
    ...(noneValue == null ? [] : [{ ...shortcut, value: noneValue, kind: 'none' }]),
  ]
  // `ancestorsOpen[k]` = the ancestor at depth k + 1 still has later siblings.
  const walk = (nodes, parentValue, ancestorsOpen) => {
    nodes.forEach((node, index) => {
      const hasChildren = node.children.length > 0
      const isExpanded = hasChildren && expanded.has(node.id)
      const isLast = index === nodes.length - 1
      const guides = node.depth > 0 ? [...ancestorsOpen.slice(0, node.depth - 1), !isLast] : []
      rows.push({ value: node.id, kind: 'folder', depth: node.depth, parentValue, hasChildren, isExpanded, isLast, guides, node })
      if (isExpanded) walk(node.children, node.id, node.depth > 0 ? guides : [])
    })
  }
  walk(tree, null, [])
  return rows
}

// Ids of the ancestors of a folder (nearest first), so a selection can be revealed.
export function ancestorFolderIds(items, id) {
  const byId = new Map(items.map((a) => [a.id, a]))
  const out = []
  const seen = new Set([id])
  for (let cur = byId.get(byId.get(id)?.parentId); cur && !seen.has(cur.id); cur = byId.get(cur.parentId)) {
    seen.add(cur.id)
    out.push(cur.id)
  }
  return out
}

// WAI-ARIA tree keyboard model. Returns { focus, toggle, select } where only the
// relevant keys are set: `focus` is the row value to move to, `toggle` is
// 'expand' | 'collapse' for the focused row, `select` selects the focused row.
export function treeKeyAction(rows, focusedValue, key) {
  const index = rows.findIndex((r) => r.value === focusedValue)
  const row = rows[index]
  if (!row) return {}
  switch (key) {
    case 'ArrowDown': return index < rows.length - 1 ? { focus: rows[index + 1].value } : {}
    case 'ArrowUp': return index > 0 ? { focus: rows[index - 1].value } : {}
    case 'Home': return { focus: rows[0].value }
    case 'End': return { focus: rows[rows.length - 1].value }
    case 'ArrowRight':
      if (row.hasChildren && !row.isExpanded) return { toggle: 'expand' }
      if (row.hasChildren) return { focus: rows[index + 1].value }
      return {}
    case 'ArrowLeft':
      if (row.hasChildren && row.isExpanded) return { toggle: 'collapse' }
      return row.parentValue != null ? { focus: row.parentValue } : {}
    case 'Enter':
    case ' ': return { select: true }
    default: return {}
  }
}
