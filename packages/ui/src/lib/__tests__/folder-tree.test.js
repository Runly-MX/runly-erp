import test from 'node:test'
import assert from 'node:assert/strict'
import { ancestorFolderIds, buildFolderTree, flattenFolderTree, folderPathLabel, treeKeyAction, visibleTreeRows } from '../folder-tree.js'

const areas = [
  { id: 'a', parentId: null, name: 'A' },
  { id: 'b', parentId: 'a', name: 'B' },
  { id: 'c', parentId: 'b', name: 'C' },
  { id: 'd', parentId: null, name: 'D' },
]
const tree = buildFolderTree(areas)

test('visible rows start with Todas and General and hide collapsed children', () => {
  assert.deepEqual(visibleTreeRows(tree, new Set()).map((r) => r.value), ['', '__none__', 'a', 'd'])
  assert.deepEqual(visibleTreeRows(tree, new Set(['a'])).map((r) => r.value), ['', '__none__', 'a', 'b', 'd'])
})

test('ancestorFolderIds lists parents nearest first', () => {
  assert.deepEqual(ancestorFolderIds(areas, 'c'), ['b', 'a'])
  assert.deepEqual(ancestorFolderIds(areas, 'a'), [])
})

test('keyboard model: arrows move, left/right collapse and expand', () => {
  const collapsed = visibleTreeRows(tree, new Set())
  assert.deepEqual(treeKeyAction(collapsed, 'a', 'ArrowRight'), { toggle: 'expand' })
  assert.deepEqual(treeKeyAction(collapsed, 'a', 'ArrowDown'), { focus: 'd' })
  const open = visibleTreeRows(tree, new Set(['a']))
  assert.deepEqual(treeKeyAction(open, 'a', 'ArrowRight'), { focus: 'b' })
  assert.deepEqual(treeKeyAction(open, 'a', 'ArrowLeft'), { toggle: 'collapse' })
  assert.deepEqual(treeKeyAction(open, 'b', 'ArrowLeft'), { focus: 'a' })
  assert.deepEqual(treeKeyAction(open, 'd', 'End'), { focus: 'd' })
  assert.deepEqual(treeKeyAction(open, 'd', 'Enter'), { select: true })
})

test('guides: ancestors that continue draw a line, the last child stops its elbow', () => {
  const t = buildFolderTree([
    { id: 'r', parentId: null, name: 'R' },
    { id: 'x', parentId: 'r', name: 'X' },
    { id: 'y', parentId: 'r', name: 'Y' },
    { id: 'z', parentId: 'x', name: 'Z' },
    { id: 'w', parentId: 'x', name: 'W' },
  ])
  const by = Object.fromEntries(visibleTreeRows(t, new Set(['r', 'x'])).map((r) => [r.value, r]))
  assert.deepEqual(by.r.guides, [])
  assert.deepEqual(by.x.guides, [true])
  assert.equal(by.y.isLast, true)
  assert.deepEqual(by.y.guides, [false])
  assert.deepEqual(by.z.guides, [true, false])
  assert.deepEqual(by.w.guides, [true, true])
  assert.deepEqual(by[''].guides, [])
})

test('the none row is optional; forest and path label', () => {
  assert.deepEqual(visibleTreeRows(tree, new Set(), null).map((r) => r.value), ['', 'a', 'd'])
  assert.deepEqual(flattenFolderTree(tree).map((n) => [n.id, n.depth]), [['a', 0], ['b', 1], ['c', 2], ['d', 0]])
  assert.equal(folderPathLabel(areas, 'c'), 'A / B / C')
})
