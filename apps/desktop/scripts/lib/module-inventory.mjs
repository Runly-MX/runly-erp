// CI-only inventory: package identities, never absolute paths or source text.
export function moduleInventoryPlugin() {
  return {
    name: 'runly-module-inventory',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter(chunk => chunk.type === 'chunk').map(chunk => ({
        file: chunk.fileName,
        modules: Object.keys(chunk.modules).flatMap(id => {
          const normalized = id.replaceAll('\\', '/')
          const marker = normalized.lastIndexOf('/node_modules/')
          return marker < 0 ? [] : [normalized.slice(marker + '/node_modules/'.length)]
        }),
      }))
      this.emitFile({ type: 'asset', fileName: 'bundle-module-inventory.json', source: JSON.stringify({ version: 1, chunks }) })
    },
  }
}
