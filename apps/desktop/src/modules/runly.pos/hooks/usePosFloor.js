import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { runly } from '../../../lib/runly'

function useToken() {
  const { session } = useAuth()
  return session?.access_token
}

export function usePosActiveMap(outletId) {
  const token = useToken()
  return useQuery({
    queryKey: ['pos', 'tables', 'active-map', outletId],
    queryFn: () => runly.pos.getActiveMap(outletId ? { outletId } : {}, token),
    select: (res) => res?.data ?? null,
    enabled: Boolean(token),
    staleTime: 15 * 1000,
    refetchInterval: 60 * 1000,
  })
}

export function usePosFloors(query = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['pos', 'floors', query],
    queryFn: () => runly.pos.listFloors(query, token),
    select: (res) => Array.isArray(res) ? res : (res?.data ?? []),
    enabled: Boolean(token),
    staleTime: 2 * 60 * 1000,
  })
}

export function useUpdateTableStatus() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ tableId, status }) =>
      runly.pos.updateTableStatus(tableId, { status }, token),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] })
      qc.invalidateQueries({ queryKey: ['pos', 'floors', 'detail'] })
    },
    onError: (err) => toast.error(err?.message ?? 'Error al actualizar estado de mesa'),
  })
}

export function useUpdateTableWaiter() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ tableId, waiterId }) =>
      runly.pos.assignTableWaiter(tableId, { waiterId }, token),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] })
      qc.invalidateQueries({ queryKey: ['pos', 'floors', 'detail'] })
    },
    onError: (err) => toast.error(err?.message ?? 'Error al asignar mesero'),
  })
}

export function usePosFloorDetail(id, { refetch = false, myTablesOnly = false } = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['pos', 'floors', 'detail', id, myTablesOnly],
    queryFn: () => runly.pos.getFloor(id, myTablesOnly ? { myTablesOnly: true } : {}, token),
    select: (res) => res?.data ?? res,
    enabled: Boolean(token) && Boolean(id),
    staleTime: 15 * 1000,
    refetchInterval: refetch ? 60 * 1000 : false,
  })
}

export function useUpdatePosFloor() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.pos.updateFloor(id, data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando plano...') }),
    onSuccess: (_, vars, ctx) => {
      toast.success('Plano actualizado', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'floors'] })
      qc.invalidateQueries({ queryKey: ['pos', 'floors', 'detail', vars.id] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al actualizar plano', { id: ctx?.toastId })
    },
  })
}

export function useCreatePosFloor() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.createFloor(data, token),
    onMutate: () => ({ toastId: toast.loading('Creando plano...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Plano creado', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'floors'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al crear plano', { id: ctx?.toastId })
    },
  })
}

export function useSaveFloorLayout() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, elements }) => runly.pos.saveFloorLayout(id, { elements }, token),
    onMutate: () => ({ toastId: toast.loading('Guardando plano...') }),
    onSuccess: (_, vars, ctx) => {
      toast.success('Plano guardado', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'floors', 'detail', vars.id] })
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al guardar plano', { id: ctx?.toastId })
    },
  })
}

export function usePublishFloor() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id) => runly.pos.publishFloor(id, token),
    onMutate: () => ({ toastId: toast.loading('Publicando plano...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Plano publicado como activo', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'floors'] })
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al publicar plano', { id: ctx?.toastId })
    },
  })
}
