import { useCallback, useMemo } from 'react'
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'

// Every call goes through runly.purchases.* (packages/sdk). Single-resource
// responses come as { data }; lists keep { data, total, page, pageSize }.
const one = (res) => (res && typeof res === 'object' && 'data' in res && !Array.isArray(res) ? res.data : res)
const errorText = (error, fallback) => error?.details?.error ?? error?.message ?? fallback
// 409 POLICY_BLOCKED carries { reasons: [{ stage, reason }] } in error.details.
const policyReasons = (error) => (error?.details?.code === 'POLICY_BLOCKED' ? error.details.reasons ?? [] : [])

function useToken() {
  return useAuth().session?.access_token
}

// (permissionKey) => boolean for the signed-in user; admins can do everything.
export function usePurchasesCan() {
  const { userProfile } = useAuth()
  const permissions = userProfile?.permissions
  return useCallback(
    (key) => Boolean(userProfile?.isAdmin || (permissions ?? []).includes(key)),
    [userProfile?.isAdmin, permissions],
  )
}

// { capabilities, stages, preset, policies } plus helpers. While loading,
// `has` answers false so nothing capability-gated flashes in.
export function useCapabilities({ enabled = true } = {}) {
  const token = useToken()
  const query = useQuery({
    queryKey: ['purchases', 'capabilities'],
    queryFn: () => runly.purchases.getCapabilities(token).then(one),
    enabled: Boolean(token) && enabled,
    staleTime: 60 * 1000,
  })
  const capabilities = query.data?.capabilities ?? {}
  const stages = useMemo(() => (query.data?.stages ?? []).filter((s) => s.mode !== 'DISABLED'), [query.data?.stages])
  const has = useCallback((key) => (key ? Boolean(capabilities[key]) : true), [capabilities])
  // { cases, requests, orders, receipts, invoices, payments }: the company has
  // such documents, so a section turned off stays readable (history).
  const history = query.data?.history ?? {}
  // Company economic mode (FINANCIAL unless Control documental is active).
  const documentary = query.data?.economicMode === 'DOCUMENTARY'
  return { ...query, capabilities, stages, has, history, documentary }
}

// Pending approvals for the sidebar badge: only for approvers, only while the
// approvals capability is on (the inbox answers 4xx otherwise).
export function usePendingApprovalsCount({ enabled = true } = {}) {
  const token = useToken()
  const can = usePurchasesCan()
  const allowed = enabled && can('purchases.approval.decide')
  const caps = useCapabilities({ enabled: allowed })
  const query = useQuery({
    queryKey: ['purchases', 'approvals', 'pending-count'],
    queryFn: () => runly.purchases.listApprovals({ status: 'PENDING', pageSize: 1 }, token),
    enabled: Boolean(token) && allowed && caps.has('approvals'),
    staleTime: 30 * 1000,
    retry: false,
  })
  return allowed && caps.has('approvals') ? Number(query.data?.total ?? 0) : 0
}

export function usePurchasesDashboard() {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'dashboard'],
    queryFn: () => runly.purchases.dashboard(token).then(one),
    enabled: Boolean(token),
    staleTime: 30 * 1000,
  })
}

// Suggested folio for a new document; a preview, not a reservation.
export function useNextNumber(kind, date, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'next-number', kind, date ?? null],
    queryFn: () => runly.purchases.nextNumber(kind, date ? { date } : {}, token).then(one),
    enabled: Boolean(token && kind && enabled),
    staleTime: 15 * 1000,
  })
}

export function usePurchasesSettings() {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'settings'],
    queryFn: () => runly.purchases.getSettings(token).then(one),
    enabled: Boolean(token),
  })
}

export function useUpdatePurchasesSettings() {
  const token = useToken()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.purchases.updateSettings(data, token).then(one),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['purchases'] })
      client.invalidateQueries({ queryKey: ['runtime-modules'] })
      toast.success('Configuración guardada')
    },
    onError: (error) => toast.error(errorText(error, 'No se pudo guardar la configuración')),
  })
}

export function useDocumentList(kind, params = {}, { enabled = true } = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', kind, 'list', params],
    queryFn: () => runly.purchases.list(kind, params, token),
    enabled: Boolean(token && kind && enabled),
    placeholderData: keepPreviousData,
  })
}

// { [view]: total } for a list's saved views under the same search/supplier,
// one pageSize=1 request each (parallel); undefined while loading.
export function useViewCounts(kind, views = [], baseParams = {}, { enabled = true } = {}) {
  const token = useToken()
  const results = useQueries({
    queries: views.map((view) => {
      const params = { ...baseParams, ...view.params, page: 1, pageSize: 1 }
      return {
        queryKey: ['purchases', kind, 'list', params],
        queryFn: () => runly.purchases.list(kind, params, token),
        enabled: Boolean(token && kind && enabled),
        staleTime: 15 * 1000,
      }
    }),
  })
  return Object.fromEntries(views.map((view, index) => [view.value, results[index]?.data?.total ?? results[index]?.data?.pagination?.total]))
}

export function useDocument(kind, id) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', kind, 'detail', id],
    queryFn: () => runly.purchases.get(kind, id, token).then(one),
    enabled: Boolean(token && kind && id),
  })
}

function useInvalidateAll() {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: ['purchases'] })
}

// Create when no id, update otherwise.
export function useSaveDocument(kind) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    mutationFn: ({ id, data }) => (id
      ? runly.purchases.update(kind, id, data, token)
      : runly.purchases.create(kind, data, token)).then(one),
    onSuccess: invalidate,
  })
}

export function useTransition(kind, id) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    // `targetId` lets a screen transition a document it just created.
    mutationFn: ({ action, targetId, ...payload }) => runly.purchases.transition(kind, targetId ?? id, action, payload, token).then(one),
    onSuccess: invalidate,
  })
}

export function useApprovals(params) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'approvals', params],
    queryFn: () => runly.purchases.listApprovals(params, token),
    enabled: Boolean(token),
  })
}

export function useDecideApproval() {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.purchases.decideApproval(id, data, token).then(one),
    onSuccess: (_, vars) => {
      invalidate()
      toast.success(vars.decision === 'APPROVED' ? 'Aprobación registrada' : 'Rechazo registrado')
    },
    onError: (error) => toast.error(errorText(error, 'No se pudo registrar la decisión')),
  })
}

export function useRelations(params, { enabled = true } = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'relations', params],
    queryFn: () => runly.purchases.listRelations(params, token).then(one),
    enabled: Boolean(token && params?.entityId && enabled),
  })
}

// Relations show up on both sides: the document and the inventory item.
export function useInvalidateRelations() {
  const client = useQueryClient()
  return () => Promise.all([
    client.invalidateQueries({ queryKey: ['purchases'] }),
    client.invalidateQueries({ queryKey: ['inventory'] }),
  ])
}

// Invoices and orders that look related but are not yet (no AI: API rules).
export function useRelationSuggestions(enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'relations', 'suggestions'],
    queryFn: () => runly.purchases.relationSuggestions(token).then(one),
    enabled: Boolean(token && enabled),
    staleTime: 30 * 1000,
  })
}

// What relating these invoices with the order would change, before confirming.
export function useInvoiceRelationPreview({ orderId, invoiceIds }, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'relations', 'invoices-preview', orderId, invoiceIds],
    queryFn: () => runly.purchases.previewInvoiceRelations({ orderId, invoiceIds }, token).then(one),
    enabled: Boolean(token && orderId && invoiceIds.length && enabled),
    placeholderData: keepPreviousData,
  })
}

export function useRelationMutations() {
  const token = useToken()
  const invalidate = useInvalidateRelations()
  const onError = (error) => toast.error(errorText(error, 'No se pudo actualizar la relación'))
  const bulk = useMutation({
    mutationFn: (data) => runly.purchases.bulkRelate(data, token).then(one),
    onSuccess: invalidate,
    onError,
  })
  const create = useMutation({
    mutationFn: (data) => runly.purchases.createRelation(data, token).then(one),
    onSuccess: invalidate,
    onError,
  })
  const remove = useMutation({
    // `id` or { id, dependents: 'keep' | 'remove', reason } (see useRelationImpact).
    mutationFn: (input) => (typeof input === 'object'
      ? runly.purchases.deleteRelation(input.id, token, { dependents: input.dependents, reason: input.reason })
      : runly.purchases.deleteRelation(input, token)),
    onSuccess: () => { invalidate(); toast.success('Relación eliminada') },
    onError,
  })
  const relateInvoices = useMutation({
    mutationFn: (data) => runly.purchases.relateInvoices(data, token).then(one),
    onSuccess: invalidate,
    onError,
  })
  return { bulk, create, remove, relateInvoices }
}

// { summary: { total, paid, balance, unrecordedLegacy, capabilityEnabled, ... }, payments: [...] }
export function useInvoicePayments(invoiceId, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'invoices', 'payments', invoiceId],
    queryFn: () => runly.purchases.listPayments(invoiceId, token).then(one),
    enabled: Boolean(token && invoiceId && enabled),
  })
}

// Record / reverse refresh the invoice, its payments and every purchases list.
export function usePaymentMutations(invoiceId) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  const record = useMutation({
    mutationFn: (data) => runly.purchases.recordPayment(invoiceId, data, token).then(one),
    onSuccess: invalidate,
  })
  const reverse = useMutation({
    mutationFn: ({ paymentId, ...data }) => runly.purchases.reversePayment(paymentId, data, token).then(one),
    onSuccess: invalidate,
  })
  return { record, reverse }
}

// { available, version, revisions: [{ versionFrom, versionTo, changes, reason, actorName, createdAt }] }
export function useRevisions(kind, id, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', kind, 'revisions', id],
    queryFn: () => runly.purchases.listRevisions(kind, id, token).then(one),
    enabled: Boolean(token && kind && id && enabled),
  })
}

export function useCorrectDocument(kind, id) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    mutationFn: (data) => runly.purchases.correctDocument(kind, id, data, token).then(one),
    onSuccess: invalidate,
  })
}

export function useReverseReceipt(receiptId) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    mutationFn: (data) => runly.purchases.reverseReceipt(receiptId, data, token).then(one),
    onSuccess: invalidate,
  })
}

// One key per attempt: a retry of the same attempt (network error, double
// click) reuses it so the API never records the movement twice.
export function newOperationKey(prefix) {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${prefix}-${random}`
}

// What unlinking a relation would do: { relation, protected, reason, dependents, dependentsModes }.
export function useRelationImpact(relationId, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'relation-impact', relationId],
    queryFn: () => runly.purchases.relationImpact(relationId, token).then(one),
    enabled: Boolean(token && relationId && enabled),
    staleTime: 0,
  })
}

export function usePropagationPreview(params, enabled) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'propagation', params],
    queryFn: () => runly.purchases.propagationPreview(params, token).then(one),
    enabled: Boolean(token && enabled),
  })
}

export function useInventoryCandidates(params, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'inventory-candidates', params],
    queryFn: () => runly.purchases.inventoryCandidates(params, token),
    enabled: Boolean(token && enabled),
    placeholderData: keepPreviousData,
  })
}

export function useCreateInventoryFromLine() {
  const token = useToken()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ lineId, items, idempotencyKey }) => runly.purchases.createInventoryFromLine(lineId, { items, idempotencyKey }, token).then(one),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['purchases'] })
      client.invalidateQueries({ queryKey: ['inventory'] })
    },
  })
}

export function useSearchDocuments(params, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'documents-search', params],
    queryFn: () => runly.purchases.searchDocuments(params, token),
    enabled: Boolean(token && enabled),
    placeholderData: keepPreviousData,
  })
}

export function useSuppliers(params = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'suppliers', params],
    queryFn: () => runly.purchases.listSuppliers(params, token),
    enabled: Boolean(token),
    placeholderData: keepPreviousData,
  })
}

export function useSupplier(contactId) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'suppliers', 'detail', contactId],
    queryFn: () => runly.purchases.getSupplier(contactId, token).then(one),
    enabled: Boolean(token && contactId),
  })
}

export function useUpdateSupplierProfile(contactId) {
  const token = useToken()
  const invalidate = useInvalidateAll()
  return useMutation({
    mutationFn: (data) => runly.purchases.updateSupplierProfile(contactId, data, token).then(one),
    onSuccess: () => { invalidate(); toast.success('Perfil de proveedor guardado') },
    onError: (error) => toast.error(errorText(error, 'No se pudo guardar el perfil')),
  })
}

// Raw search used by SupplierField (Combobox remote search).
export function useSupplierSearch() {
  const token = useToken()
  return useCallback(
    (search) => runly.purchases.listSuppliers({ search, pageSize: 20 }, token).then((res) => res?.data ?? []),
    [token],
  )
}

export { errorText, policyReasons }


// Number of files attached to a document, for the tab badge.
export function useFilesCount(entityType, recordId, enabled = true) {
  const token = useToken()
  return useQuery({
    queryKey: ['purchases', 'files-count', entityType, recordId],
    queryFn: () => runly.files.list({ moduleKey: 'runly.purchases', entityType, sourceEntityId: recordId, pageSize: 1 }, token),
    enabled: Boolean(enabled && token && recordId && entityType),
    select: (response) => Number(response?.pagination?.total ?? response?.total ?? response?.data?.length ?? 0),
  })
}
