import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { basename, extname, join } from 'node:path'

// Images packaged with a built-in template live in apps/desktop/public/website-templates/<template>/ (the admin preview
// loads them from the web origin). Applying the template copies each referenced image into the company's Files once
// (deduplicated by checksum) and the documents store `file:<id>`, the only image reference publication pins. They are
// PUBLIC website files: stock imagery any editor of the company may publish (a private file needs its uploader or an admin).
const PUBLIC_DIR = fileURLToPath(new URL('../../../desktop/public', import.meta.url))
const ASSET_PATH = /^\/website-templates\/[a-z0-9-]+\/[a-z0-9-]+\.(?:webp|png|jpe?g)$/
const MIME = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }
// Company files, like any image the company owns: the editor and Files only show company-scoped entity types.
export const TEMPLATE_ASSET_ENTITY = 'Company'

const walk = (value, visit) => {
  if (typeof value === 'string') return visit(value)
  if (Array.isArray(value)) return value.map((inner) => walk(inner, visit))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, walk(inner, visit)]))
  return value
}

/** Packaged image paths (under `root`) referenced anywhere in the given documents or fragments. */
export function templateAssetPaths(documents, root) {
  const found = new Set()
  for (const doc of documents) walk(doc?.blocks ?? {}, (v) => { if (v.startsWith(root)) found.add(v); return v })
  return [...found].sort()
}

/** Same document with every packaged path replaced by its `file:<id>` reference. */
export const replaceTemplateAssets = (document, refs) => ({ ...document, blocks: walk(document.blocks, (v) => refs.get(v) ?? v) })

export const readTemplateAsset = (path) => readFile(join(PUBLIC_DIR, path))

/**
 * Ensures one company file per packaged image and returns path -> `file:<id>`. Storage writes happen outside any
 * database transaction; a retried or repeated apply reuses the file with the same checksum.
 */
export async function installTemplateAssets({ prisma, files, companyId, siteId, paths, read = readTemplateAsset }) {
  const refs = new Map()
  for (const path of paths) {
    if (!ASSET_PATH.test(path)) throw new Error(`Invalid template asset path: ${path}`)
    const bytes = await read(path)
    const checksum = createHash('sha256').update(bytes).digest('hex')
    let asset = await prisma.fileAsset.findFirst({ where: { entityId: companyId, moduleKey: 'runly.website', entityType: TEMPLATE_ASSET_ENTITY, visibility: 'PUBLIC', checksum, enabled: true }, select: { id: true } })
    if (!asset) {
      const file = new File([bytes], basename(path), { type: MIME[extname(path)] })
      asset = await files.uploadForCompany({ companyId, file, fields: { moduleKey: 'runly.website', entityType: TEMPLATE_ASSET_ENTITY, entityId: siteId, visibility: 'PUBLIC', metadata: JSON.stringify({ templateAsset: path }) } })
    }
    refs.set(path, `file:${asset.id}`)
  }
  return refs
}
