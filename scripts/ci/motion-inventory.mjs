// A preload filename is data; minified executable code can lose its function name.
// The bundler's package identities distinguish both cases without changing budgets
// or relying on a chunk name chosen to satisfy a content signature.
export function inspectMotionInventory(inventory, closure) {
  const invalid = { valid: false, exists: false, leaked: [] }
  if (inventory?.version !== 1 || !Array.isArray(inventory.chunks)) return invalid
  const chunks = new Map()
  for (const chunk of inventory.chunks) {
    if (typeof chunk.file !== 'string' || !Array.isArray(chunk.modules) || chunk.modules.some(id => typeof id !== 'string') || chunks.has(chunk.file)) return invalid
    chunks.set(chunk.file, chunk.modules)
  }
  if ([...closure].some(file => !chunks.has(file))) return invalid
  const containsMotion = modules => modules.some(id => /^(?:motion|framer-motion|motion-dom|motion-utils)\//.test(id))
  return { valid: true, exists: [...chunks.values()].some(containsMotion), leaked: [...closure].filter(file => containsMotion(chunks.get(file))) }
}
