import { useMemo, useState } from 'react'
import { itemLabel } from '../lib/item-label.js'
import { useNavigate, useParams } from 'react-router-dom'
import { ConfirmDialog, RecordHeader, DetailSkeleton, Tooltip, TooltipTrigger, TooltipContent, isNewTabClick, openInNewTab, NotFoundState, DetailViewDesigner, applyDetailView, placedFieldKeys } from '@runly/ui'
import { InventoryItemPresentation, inventoryPresentationBlueprint } from '@runly/ui/integrations'
import { ArrowLeft, FolderInput, LayoutDashboard, Plus, PowerOff, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { useInventoryItem, useDeleteInventoryItem } from '../hooks/useInventoryItems.js'
import { useInventoryCan } from '../hooks/useInventoryAdmin.js'
import { AreaMoveDialog } from '../components/areas/AreaMoveDialog.jsx'
import { useAreaChoices } from '../hooks/useAreaChoices.js'
import { AREA_NONE, areaPathLabel } from '../lib/area-tree.js'
import { componentRegistry } from '../../../lib/moduleComponentRegistry.js'
import { CanvasReferences } from '../../runly.canvas/components/CanvasReferences.jsx'
import { ConnectionSections } from '../../../shell/connections/ConnectionSections.jsx'
import { ComponentsCard } from '../components/ComponentsCard.jsx'
import { CustodyRelatedCard } from '../components/custody/CustodyRelatedList.jsx'
import { useMiraiRecordContext, openMiraiSidebar } from '../../runly.chat/lib/miraiPageContext.js'
import { RecordTasks } from '../../../components/RecordTasks.jsx'
import { useDetailView } from '../../../hooks/useDetailView.js'
import { useInventoryCustomFields } from '../hooks/useInventoryCatalogs.js'
import { formatCustomValue } from '../components/InventoryDetailCustomFieldsSection.jsx'
import { hasCustomFieldValue } from '../lib/custom-values.js'

const API_BASE = getApiUrl()
const VIEW_KEY = 'inventory.item.detail'
const BASE_BLUEPRINT = inventoryPresentationBlueprint('DETAIL')

// Custom field defs placeable in the company's detail view cards (custom:<fieldId>).
const customFieldDef = (field) => ({ field: `custom:${field.id}`, label: field.label, icon: 'SlidersHorizontal', ...(field.fieldType === 'textarea' ? { type: 'markdown' } : {}) })

export default function InventoryItemDetail() {
  const { '*': wildcard } = useParams()
  const id = useMemo(() => (wildcard ?? '').split('/')[1] ?? null, [wildcard])
  const navigate = useNavigate()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  const { areas, writeOptions } = useAreaChoices()

  const { session } = useAuth()
  const token = session?.access_token
  const { activeCompanyId } = useActiveCompany()

  const { data, isLoading } = useInventoryItem(id)
  const deleteItem = useDeleteInventoryItem()
  const item = data?.data ?? data
  // The "Etiqueta / QR" section is shown only with inventory.label.read.
  const can = useInventoryCan()
  const canReadLabels = can('inventory.label.read')
  const canDesignView = can('inventory.customfield.manage')
  const [designOpen, setDesignOpen] = useState(false)
  const detailView = useDetailView(VIEW_KEY)
  // All of the company's custom fields, only while the designer is open.
  const { data: companyCustomFields } = useInventoryCustomFields('all', { enabled: designOpen })
  const itemCustomDefs = useMemo(() => (item?.customValues ?? []).filter((cv) => cv?.field).map((cv) => customFieldDef({ ...cv.field, id: cv.fieldId ?? cv.field.id })), [item?.customValues])
  const designerFields = useMemo(() => {
    const list = companyCustomFields?.data ?? companyCustomFields ?? []
    const defs = (Array.isArray(list) ? list : []).filter((field) => !field.onDemand).map(customFieldDef)
    return [...defs, ...itemCustomDefs.filter((def) => !defs.some((d) => d.field === def.field))]
  }, [companyCustomFields, itemCustomDefs])
  const blueprint = useMemo(() => applyDetailView(BASE_BLUEPRINT, detailView.view, itemCustomDefs), [detailView.view, itemCustomDefs])
  // The "Área" field of Identificación only exists once the company uses areas.
  const detailData = useMemo(() => {
    if (!item) return item
    const hasAreas = areas.length > 0
    const areaPath = item.areaId ? (areaPathLabel(areas, item.areaId) || 'Área sin acceso') : 'General'
    const placed = placedFieldKeys(detailView.view)
    const custom = {}
    const placedCustomFieldIds = new Set()
    for (const cv of item.customValues ?? []) {
      const fieldId = cv?.fieldId ?? cv?.field?.id
      if (!fieldId || !placed.has(`custom:${fieldId}`)) continue
      placedCustomFieldIds.add(fieldId)
      if (hasCustomFieldValue(cv)) custom[`custom:${fieldId}`] = formatCustomValue(cv.field, cv.value)
    }
    const hasCustomValues = Boolean(item.hasCustomValues) && (item.customValues ?? []).some((cv) => hasCustomFieldValue(cv) && !placedCustomFieldIds.has(cv.fieldId ?? cv.field.id))
    return { ...item, ...custom, placedCustomFieldIds, hasCustomValues, canReadLabels, hasAreas, areaPath, areaFilterValue: item.areaId || AREA_NONE }
  }, [item, canReadLabels, areas, detailView.view])
  useMiraiRecordContext({ recordType: 'item', recordId: id, label: item?.name })

  if (isLoading) {
    return (
      <div className="p-4 md:p-6">
        <DetailSkeleton />
      </div>
    )
  }

  if (!item) {
    return (
      <NotFoundState title="Este activo no existe" description="Puede que se haya eliminado o que pertenezca a otra empresa." back={{ label: "Ver inventario", onClick: () => navigate('/app/m/runly.inventory/inventory') }} home={{ label: "Ir al inicio", onClick: () => navigate("/app/home") }} />
    )
  }

  // A deregistered item is read-only (the API refuses edits too).
  const readOnly = item.adminStatus === 'deregistered'
  const canMoveArea = !readOnly && writeOptions.length > 0
  const fieldActions = canMoveArea ? {
    areaPath: (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Mover de área"
            onClick={() => setMoveOpen(true)}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <FolderInput className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Mover de área</TooltipContent>
      </Tooltip>
    ),
  } : undefined

  const handleDelete = async () => {
    await deleteItem.mutateAsync(id)
    toast.success('Activo desactivado', { description: 'Puedes reactivarlo o eliminarlo definitivamente en Desactivados.' })
    navigate('/app/m/runly.inventory/inventory')
  }

  return (
    <div className="px-4 pb-6 md:px-6 space-y-6 min-h-dvh">
      <RecordHeader
        bleed
        titleOnScroll
        crumbs={[
          { label: 'Inventario', onClick: () => navigate('/app/m/runly.inventory/inventory') },
          { label: itemLabel(item) },
        ]}
        title={itemLabel(item)}
        share={{ title: itemLabel(item) }}
        actions={[
          { key: 'back', label: 'Volver', icon: <ArrowLeft className="h-4 w-4" />, placement: 'collapse', onClick: () => navigate('/app/m/runly.inventory/inventory') },
          { key: 'ai', label: 'Consultar con IA', icon: <Sparkles className="h-4 w-4" />, placement: 'menu', onClick: () => openMiraiSidebar() },
          { key: 'design', label: 'Personalizar vista', icon: <LayoutDashboard className="h-4 w-4" />, placement: 'menu', hidden: !canDesignView, onClick: () => setDesignOpen(true) },
          { key: 'new', label: 'Nuevo inventario', icon: <Plus className="h-4 w-4" />, placement: 'menu', onClick: () => navigate('/app/m/runly.inventory/inventory/new') },
          { key: 'deactivate', label: 'Desactivar', icon: <PowerOff className="h-4 w-4" />, placement: 'menu', destructive: true, onClick: () => setDeleteOpen(true) },
          { key: 'edit', label: 'Editar', variant: 'default', hidden: readOnly, onClick: () => navigate(`/app/m/runly.inventory/inventory/${id}/edit`) },
        ]}
      />
      <InventoryItemPresentation
        blueprint={blueprint}
        data={detailData}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        componentRegistry={componentRegistry}
        onBack={() => navigate('/app/m/runly.inventory/inventory')}
        onFilterByValue={({ param, value }, event) => {
          const url = `/app/m/runly.inventory/inventory?${new URLSearchParams({ [param]: value })}`
          if (event && isNewTabClick(event)) openInNewTab(url)
          else navigate(url)
        }}
        onEdit={readOnly ? undefined : () => navigate(`/app/m/runly.inventory/inventory/${id}/edit`)}
        onFill={readOnly ? undefined : () => navigate(`/app/m/runly.inventory/inventory/${id}/edit`)}
        fieldActions={fieldActions}
        mainExtra={<><ComponentsCard itemId={id} itemName={item.name} readOnly={readOnly} /><CustodyRelatedCard itemId={id} /><ConnectionSections targetType="inventory_item" targetId={id} /></>}
        extras={{ activity: <RecordTasks type="inventory_item" id={id} /> }}
        asideExtra={<CanvasReferences moduleKey="runly.inventory" entityType="inventory_item" entityId={id} />}
        heroActions={false}
      />
      {canDesignView ? (
        <DetailViewDesigner
          open={designOpen}
          onOpenChange={setDesignOpen}
          blueprint={BASE_BLUEPRINT}
          view={detailView.view}
          extraFields={designerFields}
          saving={detailView.save.isPending || detailView.reset.isPending}
          onSave={(view) => detailView.save.mutate(view, { onSuccess: () => setDesignOpen(false) })}
          onReset={() => detailView.reset.mutateAsync().then(() => setDesignOpen(false)).catch(() => null)}
        />
      ) : null}
      <AreaMoveDialog open={moveOpen} onOpenChange={setMoveOpen} itemIds={[id]} options={writeOptions} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Desactivar activo"
        description={`"${itemLabel(item)}": Dejará de mostrarse en el inventario; sus datos se conservan. Podrás reactivarlo o eliminarlo definitivamente en Inventario > Desactivados.`}
        confirmLabel="Desactivar"
        onConfirm={handleDelete}
      />
    </div>
  )
}
