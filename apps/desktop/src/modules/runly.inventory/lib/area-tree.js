// Inventory areas helpers on top of the shared folder tree.
import { FOLDER_NONE, buildFolderTree, flattenFolderTree, folderPathLabel } from '@runly/ui/folder-tree'

export {
  FOLDER_NONE as AREA_NONE,
  buildFolderTree as buildAreaTree,
  flattenFolderTree as flattenAreaTree,
  folderPathLabel as areaPathLabel,
}

const WRITE_ROLES = new Set(['editor', 'manager'])

// Ids of an area and all its descendants (a parent cannot move under them).
export function descendantIds(areas, areaId) {
  const out = new Set([areaId])
  let grew = true
  while (grew) {
    grew = false
    for (const a of areas) {
      if (a.parentId && out.has(a.parentId) && !out.has(a.id)) { out.add(a.id); grew = true }
    }
  }
  return out
}

export const canWriteAreaRole = (role) => WRITE_ROLES.has(role)

// Options for the area list filter: General first, then every visible area as "Padre / Hijo".
export function areaFilterOptions(areas = []) {
  if (!areas.length) return []
  return [
    { value: FOLDER_NONE, label: 'General (sin área)' },
    ...flattenFolderTree(buildFolderTree(areas)).map((a) => ({ value: a.id, label: folderPathLabel(areas, a.id) })),
  ]
}

// Areas where the user may put items. `requireArea` (scoping on and no inventory.scope.all)
// removes the General choice because a limited user cannot create unscoped items.
export function areaWriteOptions(areas = [], { requireArea = false } = {}) {
  const writable = areas.filter((a) => canWriteAreaRole(a.role))
  const writableSet = new Set(writable.map((a) => a.id))
  const options = flattenFolderTree(buildFolderTree(areas))
    .filter((a) => writableSet.has(a.id))
    .map((a) => ({ value: a.id, label: folderPathLabel(areas, a.id) }))
  return requireArea ? options : [{ value: FOLDER_NONE, label: 'General (sin área)' }, ...options]
}
