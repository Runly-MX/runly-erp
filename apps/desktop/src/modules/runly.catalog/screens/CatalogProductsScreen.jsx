// apps/desktop/src/modules/runly.catalog/screens/CatalogProductsScreen.jsx
import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ConfirmDialog, PageHeader, RunlyTable, StatusCounters, createUrlBatcher } from '@runly/ui'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly.js'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { companyFetch } from '../../../lib/companyFetch.js'
import { productCellRegistry } from '../components/ProductListCells.jsx'
import ProductQuickCreateDialog from '../components/ProductQuickCreateDialog.jsx'
import CatalogImportDialog from '../components/CatalogImportDialog.jsx'
import { useCatalogAccess, useCatalogCategories, useCatalogOutlets } from '../lib/catalogData.js'
import { classifyCommerceError } from '../lib/commerceCommand.js'
import { buildProductsBlueprint } from '../lib/products-list-blueprint.js'

const API_BASE_URL = getApiUrl()

// Each counter is a value of the "Web" or "Existencias" filter.
const COUNTER_FILTERS = {
  all: {},
  published: { published: 'true' },
  draft: { published: 'false' },
  low: { stockStatus: 'low' },
  out: { stockStatus: 'out' },
}

export default function CatalogProductsScreen() {
  const { token, canCreate, canUpdate, canDelete, canAdjustStock, canCost } = useCatalogAccess()
  const [importOpen, setImportOpen] = useState(false)
  const { activeCompanyId } = useActiveCompany()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const categories = useCatalogCategories(token)
  const { outlets } = useCatalogOutlets(token)

  const [refreshSignal, setRefreshSignal] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)

  const resolveThumbnail = useMemo(() => createUrlBatcher(async (ids, variant) => {
    if (!token || !activeCompanyId) return {};
    const response = await companyFetch(`${API_BASE_URL}/catalog/products/image-urls`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Runly-Company-Id': activeCompanyId },
      body: JSON.stringify({ fileIds: ids, variant }),
    });
    if (!response.ok) throw new Error('No se pudieron cargar las imágenes');
    return (await response.json())?.data ?? {};
  }), [token, activeCompanyId])
  const blueprint = useMemo(() => buildProductsBlueprint({
    resolveThumbnail,
    categoryOptions: categories.map((c) => ({ value: c.id, label: c.name })),
    outletOptions: outlets.map((o) => ({ value: o.id, label: o.name })),
  }), [categories, outlets, resolveThumbnail])

  // Mirrors the table's "Web" and "Existencias" filters; null until it reports them.
  const [channel, setChannel] = useState(null)
  const filters = channel?.companyId === activeCompanyId ? channel.filters : null
  const syncChannel = useCallback(({ filters: applied }) => {
    const next = { published: applied.published ?? '', stockStatus: applied.stockStatus ?? '' }
    setChannel((current) => (current?.companyId === activeCompanyId && current.filters.published === next.published && current.filters.stockStatus === next.stockStatus
      ? current : { companyId: activeCompanyId, filters: next }))
  }, [activeCompanyId])
  const activeCounter = Object.keys(COUNTER_FILTERS).find((key) => {
    const { published = '', stockStatus = '' } = COUNTER_FILTERS[key]
    return published === (filters?.published ?? '') && stockStatus === (filters?.stockStatus ?? '')
  }) ?? null
  const selectCounter = (value) => {
    const patch = value === activeCounter ? {} : COUNTER_FILTERS[value]
    setChannel({ companyId: activeCompanyId, filters: { published: '', stockStatus: '', ...patch } })
  }

  const { data: statsData, isLoading: statsLoading } = useQuery({
    queryKey: ['catalog-product-stats', token],
    queryFn: () => runly.catalog.getProductStats(token),
    enabled: Boolean(token),
    staleTime: 30_000,
  })
  const stats = statsData?.data

  function refresh() {
    setRefreshSignal((n) => n + 1)
    queryClient.invalidateQueries({ queryKey: ['catalog-products'] })
    queryClient.invalidateQueries({ queryKey: ['catalog-product-stats'] })
  }

  const deleteMutation = useMutation({
    mutationFn: (id) => runly.catalog.deleteProduct(id, token),
    onSuccess: () => { setConfirmDelete(null); refresh(); toast.success('Producto eliminado') },
    onError: (err) => toast.error(classifyCommerceError(err).message),
  })

  // Publish/unpublish and delete are the only bulk actions with real
  // endpoints; each item reports its own failure count.
  const bulkMutation = useMutation({
    mutationFn: async ({ action, ids }) => {
      const call = { publish: runly.catalog.publishProduct, unpublish: runly.catalog.unpublishProduct, delete: runly.catalog.deleteProduct }[action]
      const results = await Promise.allSettled(ids.map((id) => call(id, token)))
      const failed = results.filter((r) => r.status === 'rejected').length
      if (failed) throw new Error(`${failed} de ${ids.length} no se pudieron actualizar. Revisa tu permiso o vuelve a intentarlo.`)
      return { action, count: ids.length }
    },
    onSuccess: ({ action, count }) => {
      toast.success(`${count} producto(s) ${{ publish: 'publicado(s) en web', unpublish: 'retirado(s) de la web', delete: 'eliminado(s)' }[action]}`)
      refresh()
    },
    onError: (err) => { toast.error(err.message); refresh() },
  })

  const bulkActions = useMemo(() => [
    canUpdate && { label: 'Publicar en web', icon: Eye, onClick: (rows) => bulkMutation.mutate({ action: 'publish', ids: rows.map((r) => r.id) }) },
    canUpdate && { label: 'Retirar de la web', icon: EyeOff, onClick: (rows) => bulkMutation.mutate({ action: 'unpublish', ids: rows.map((r) => r.id) }) },
    canDelete && { label: 'Eliminar', icon: Trash2, variant: 'destructive', onClick: (rows) => setConfirmBulkDelete(rows.map((r) => r.id)) },
  ].filter(Boolean), [canUpdate, canDelete, bulkMutation])

  const counterItems = stats ? [
    { value: 'all', label: 'Activos', count: stats.total },
    { value: 'published', label: 'Publicados en web', count: stats.published, color: '#10b981' },
    { value: 'draft', label: 'Borradores web', count: stats.draft, color: '#64748b' },
    { value: 'low', label: 'Existencias bajas', count: stats.lowStock, color: '#d97706' },
    { value: 'out', label: 'Agotados', count: stats.outOfStock, color: '#dc2626' },
  ] : []

  const openProduct = (product) => navigate(`/app/m/runly.catalog/${product.id}`)

  return (
    <div className="min-h-dvh space-y-5 p-4 md:p-6">
      <PageHeader
        eyebrow="Catálogo"
        title="Productos"
        description="Lo que vendes: precios, códigos, disponibilidad en punto de venta y en la web."
        actions={(
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setImportOpen(true)} className="max-sm:h-11">Importar / exportar</Button>
            {canCreate && (
              <Button onClick={() => setCreateOpen(true)} className="max-sm:h-11">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo producto
              </Button>
            )}
          </div>
        )}
      />

      <CatalogImportDialog open={importOpen} onOpenChange={setImportOpen} token={token} canCost={canCost} />

      {(statsLoading || stats) && (
        <StatusCounters items={counterItems} active={activeCounter} onSelect={selectCounter} isLoading={statsLoading} skeletonCount={5} />
      )}

      <RunlyTable
        key={activeCompanyId}
        blueprint={blueprint}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE_URL}
        componentRegistry={productCellRegistry}
        onView={openProduct}
        rowHref={(row) => `/app/m/runly.catalog/${row.id}`}
        externalFilters={filters}
        onContextChange={syncChannel}
        onEdit={canUpdate ? openProduct : undefined}
        onDelete={canDelete ? setConfirmDelete : undefined}
        onEmptyCreate={canCreate ? () => setCreateOpen(true) : undefined}
        refreshSignal={refreshSignal}
        bulkActions={bulkActions}
      />

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(v) => !v && setConfirmDelete(null)}
        icon={Trash2}
        tone="destructive"
        title="Eliminar producto"
        description="Dejará de aparecer en el catálogo, en POS y en la web. Su historial de ventas y movimientos se conserva."
        detail={confirmDelete?.name}
        confirmLabel="Eliminar"
        onConfirm={() => deleteMutation.mutate(confirmDelete.id)}
        loading={deleteMutation.isPending}
      />
      <ConfirmDialog
        open={Boolean(confirmBulkDelete)}
        onOpenChange={(v) => !v && setConfirmBulkDelete(null)}
        icon={Trash2}
        tone="destructive"
        title="Eliminar productos seleccionados"
        description="Dejarán de aparecer en el catálogo, en POS y en la web. Su historial se conserva."
        detail={`${confirmBulkDelete?.length ?? 0} producto(s)`}
        confirmLabel="Eliminar"
        onConfirm={() => { bulkMutation.mutate({ action: 'delete', ids: confirmBulkDelete }); setConfirmBulkDelete(null) }}
        loading={bulkMutation.isPending}
      />
      {canCreate && (
        <ProductQuickCreateDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          token={token}
          canAdjustStock={canAdjustStock}
          onCreated={(row) => navigate(`/app/m/runly.catalog/${row.id}`)}
        />
      )}
    </div>
  )
}
