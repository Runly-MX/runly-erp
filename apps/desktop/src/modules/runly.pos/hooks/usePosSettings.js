import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { runly } from '../../../lib/runly'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { selectPosSettings } from '../lib/posSettings.js'

function useScope() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  return { token:session?.access_token, companyId:activeCompanyId }
}

export function usePosSettings() {
  const {token,companyId} = useScope()
  return useQuery({
    queryKey: ['pos', 'settings', companyId, token],
    queryFn: () => runly.pos.getSettings(token),
    // The API wraps the row in { data }; screens read the settings themselves.
    select: selectPosSettings,
    enabled: Boolean(token && companyId),
    staleTime: 5 * 60 * 1000,
  })
}

export function useUpdatePosSettings() {
  const {token,companyId} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.updateSettings(data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando configuración...') }),
    onSuccess: (result, __, ctx) => {
      toast.success('Configuración guardada', { id: ctx?.toastId })
      qc.setQueryData(['pos','settings',companyId,token],result)
      qc.invalidateQueries({ queryKey: ['pos', 'settings'] })
      // The business mode is applied to every outlet: sidebar and register follow it.
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
      qc.invalidateQueries({ queryKey: ['pos-nav-modes'] })
      qc.invalidateQueries({ queryKey: ['pos-retail-context'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al guardar', { id: ctx?.toastId })
    },
  })
}

export function usePosOutlets() {
  const {token,companyId} = useScope()
  return useQuery({
    queryKey: ['pos', 'outlets', companyId, token],
    queryFn: () => runly.pos.listOutlets(token),
    select: (res) => Array.isArray(res) ? res : (res?.data ?? []),
    enabled: Boolean(token && companyId),
    staleTime: 5 * 60 * 1000,
  })
}

export function useCreatePosOutlet() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.createOutlet(data, token),
    onMutate: () => ({ toastId: toast.loading('Creando sucursal...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Sucursal creada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
      qc.invalidateQueries({ queryKey: ['pos-nav-modes'] })
      qc.invalidateQueries({ queryKey: ['pos-retail-context'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al crear sucursal', { id: ctx?.toastId })
    },
  })
}

export function useUpdatePosOutlet() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.pos.updateOutlet(id, data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando sucursal...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Sucursal actualizada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
      qc.invalidateQueries({ queryKey: ['pos-nav-modes'] })
      qc.invalidateQueries({ queryKey: ['pos-retail-context'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al guardar sucursal', { id: ctx?.toastId })
    },
  })
}

export function usePosTerminals() {
  const {token,companyId} = useScope()
  return useQuery({
    queryKey: ['pos', 'terminals', companyId, token],
    queryFn: () => runly.pos.listTerminals(token),
    select: (res) => Array.isArray(res) ? res : (res?.data ?? []),
    enabled: Boolean(token && companyId),
    staleTime: 5 * 60 * 1000,
  })
}

export function useCreatePosTerminal() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.createTerminal(data, token),
    onMutate: () => ({ toastId: toast.loading('Creando caja...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Caja creada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'terminals'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'No se pudo crear la caja', { id: ctx?.toastId })
    },
  })
}

export function useUpdatePosTerminal() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.pos.updateTerminal(id, data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando caja...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Caja actualizada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'terminals'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'No se pudo guardar la caja', { id: ctx?.toastId })
    },
  })
}

export function usePosPaymentMethods() {
  const {token,companyId} = useScope()
  return useQuery({
    queryKey: ['pos', 'payment-methods', companyId, token],
    queryFn: () => runly.pos.listPaymentMethods(token),
    select: (res) => Array.isArray(res) ? res : (res?.data ?? []),
    enabled: Boolean(token && companyId),
    staleTime: 10 * 60 * 1000,
  })
}

export function useCreatePosPaymentMethod() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.createPaymentMethod(data, token),
    onMutate: () => ({ toastId: toast.loading('Agregando forma de pago...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Forma de pago agregada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'payment-methods'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'No se pudo agregar', { id: ctx?.toastId })
    },
  })
}

export function useUpdatePosPaymentMethod() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.pos.updatePaymentMethod(id, data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Forma de pago actualizada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'payment-methods'] })
      qc.invalidateQueries({ queryKey: ['pos', 'places'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'No se pudo guardar', { id: ctx?.toastId })
    },
  })
}

export function usePosStations(query = {}) {
  const {token,companyId} = useScope()
  return useQuery({
    queryKey: ['pos', 'stations', companyId, token, query],
    queryFn: () => runly.pos.listStations(query, token),
    select: (res) => Array.isArray(res) ? res : (res?.data ?? []),
    enabled: Boolean(token && companyId),
    staleTime: 5 * 60 * 1000,
  })
}

export function useCreatePosStation() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data) => runly.pos.createStation(data, token),
    onMutate: () => ({ toastId: toast.loading('Creando estación...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Estación creada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'stations'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al crear estación', { id: ctx?.toastId })
    },
  })
}

export function useRemovePosStation() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id) => runly.pos.removeStation(id, token),
    onMutate: () => ({ toastId: toast.loading('Eliminando estación...') }),
    onSuccess: (_, __, ctx) => { toast.success('Estación eliminada', { id: ctx?.toastId }); qc.invalidateQueries({ queryKey: ['pos'] }) },
    onError: (err, __, ctx) => toast.error(err?.message ?? 'No se pudo eliminar la estación', { id: ctx?.toastId }),
  })
}

export function useUpdatePosStation() {
  const {token} = useScope()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }) => runly.pos.updateStation(id, data, token),
    onMutate: () => ({ toastId: toast.loading('Guardando estación...') }),
    onSuccess: (_, __, ctx) => {
      toast.success('Estación actualizada', { id: ctx?.toastId })
      qc.invalidateQueries({ queryKey: ['pos', 'stations'] })
    },
    onError: (err, __, ctx) => {
      toast.error(err?.message ?? 'Error al guardar estación', { id: ctx?.toastId })
    },
  })
}
