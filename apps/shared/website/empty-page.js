// Shared by page creation and the editor's historical-empty-document adapter.
// Node identifiers belong to the document; database IDs remain database-generated.
export function emptyWebsitePage(page = {}) {
  return {
    schemaVersion: 1,
    id: `page_${page.id ?? page.slug ?? 'new'}`,
    slug: page.routePath ?? '/',
    title: page.title ?? 'Nueva página',
    visibility: page.visibility ?? 'public',
    regions: { main: { id: 'region_main', children: [] } },
    blocks: {},
    seo: { title: page.title ?? '', description: '', canonical: null, ogImageAssetId: null, ...(page.seo ?? {}) },
  }
}
