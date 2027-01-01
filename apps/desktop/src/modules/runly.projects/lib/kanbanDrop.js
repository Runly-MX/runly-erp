import { closestCenter } from '@dnd-kit/core'

// The column under the pointer wins. By distance alone, the centre of a tall empty
// column is farther than the cards next to it, and a task dropped at its top went back.
export function taskDropTarget({ pointerCoordinates, droppableRects, droppableContainers, ...args }, tasksByStatus) {
  if (!pointerCoordinates) return null
  const { x, y } = pointerCoordinates
  const statusId = Object.keys(tasksByStatus).find((id) => {
    const rect = droppableRects.get(id)
    return rect && x >= rect.left && x <= rect.right
  })
  if (!statusId) return null
  const ids = tasksByStatus[statusId].map((task) => task.id)
  const belowAll = ids.every((id) => (droppableRects.get(id)?.bottom ?? 0) < y)
  const containers = droppableContainers.filter((c) => (belowAll ? c.id === statusId : ids.includes(c.id)))
  return closestCenter({ ...args, pointerCoordinates, droppableRects, droppableContainers: containers })
}
