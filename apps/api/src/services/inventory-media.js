import { scopeWhere } from './inventory-scope.js'
import { splitSearchTerms } from '../lib/search-tokens.js'

// Company-wide list of the files attached to inventory items (photos and
// documents), newest first, for the Multimedia gallery.
const MAX_PAGE_SIZE = 200
const IMAGE = { startsWith: 'image/' }

// itemIds: items matched by the full inventory search (same engine as the list);
// when given, any file of those items matches, on top of its own label/name.
// scope (optional): only files of items in the caller's areas.
export function mediaWhere(companyId, { kind, search, itemId, itemIds } = {}, scope = null) {
  const terms = splitSearchTerms(search)
  return {
    item: { companyId, enabled: true, ...(scopeWhere(scope) ?? {}) },
    ...(itemId ? { itemId } : {}),
    fileAsset: {
      enabled: true,
      ...(kind === 'image' ? { mimeType: IMAGE } : {}),
      ...(kind === 'file' ? { NOT: { mimeType: IMAGE } } : {}),
    },
    ...(terms.length ? {
      OR: [
        ...terms.flatMap((term) => [
          { label: { contains: term, mode: 'insensitive' } },
          { fileAsset: { originalName: { contains: term, mode: 'insensitive' } } },
          { item: { name: { contains: term, mode: 'insensitive' } } },
          { item: { assetTag: { contains: term, mode: 'insensitive' } } },
        ]),
        ...(itemIds?.length ? [{ itemId: { in: itemIds } }] : []),
      ],
    } : {}),
  }
}

export async function listInventoryMedia(prisma, companyId, query = {}, scope = null) {
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.pageSize) || 120))
  const page = Math.max(1, Number(query.page) || 1)
  const where = mediaWhere(companyId, query, scope)
  const [rows, total] = await Promise.all([
    prisma.invItemFile.findMany({
      where,
      include: {
        fileAsset: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, contentRevision: true } },
        item: { select: { id: true, name: true, assetTag: true } },
      },
      orderBy: [{ createdAt: query.sort === 'asc' ? 'asc' : 'desc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.invItemFile.count({ where }),
  ])
  return {
    data: rows.map((row) => ({
      id: row.id,
      fileAssetId: row.fileAssetId,
      name: row.label || row.fileAsset.originalName,
      originalName: row.fileAsset.originalName,
      mimeType: row.fileAsset.mimeType,
      contentRevision: row.fileAsset.contentRevision,
      sizeBytes: row.fileAsset.sizeBytes == null ? null : Number(row.fileAsset.sizeBytes),
      createdAt: row.createdAt,
      isCover: row.isCover,
      itemId: row.item.id,
      itemName: row.item.name,
      assetTag: row.item.assetTag,
    })),
    pagination: { page, pageSize, total },
  }
}
