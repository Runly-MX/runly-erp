import { z } from 'zod'

export const createTareaSchema = z.object({
  titulo: z.string().min(1),
  horas: z.number().nullable().optional(),
  proyecto: z.string().uuid().nullable().optional(),
})

export const updateTareaSchema = z.object({
  titulo: z.string().optional(),
  horas: z.number().nullable().optional(),
  proyecto: z.string().uuid().nullable().optional(),
})
