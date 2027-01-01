import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskDropTarget } from '../kanbanDrop.js'

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const rects = new Map([
  ['todo', rect(0, 0, 200, 800)], ['doing', rect(220, 0, 200, 800)],
  ['a', rect(0, 10, 200, 60)], ['b', rect(0, 80, 200, 60)],
])
const columns = { todo: [{ id: 'a' }, { id: 'b' }], doing: [] }
const drop = (x, y) => taskDropTarget({
  pointerCoordinates: { x, y },
  collisionRect: rect(x - 100, y - 30, 200, 60),
  droppableRects: rects,
  droppableContainers: [...rects.keys()].map((id) => ({ id })),
}, columns)?.[0]?.id

test('the top of an empty column takes the task, not the nearest card beside it', () => {
  assert.equal(drop(230, 40), 'doing')
})

test('over a card takes its place; below the last card goes to the end of the column', () => {
  assert.equal(drop(100, 105), 'b')
  assert.equal(drop(100, 600), 'todo')
})

test('outside every column, or with the keyboard, the default rule decides', () => {
  assert.equal(drop(900, 40), undefined)
  assert.equal(taskDropTarget({ pointerCoordinates: null }, columns), null)
})
