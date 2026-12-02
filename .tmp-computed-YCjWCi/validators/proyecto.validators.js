import { z } from 'zod'

export const createProyectoSchema = z.object({
  nombre: z.string().min(1),
  horas_estimadas: z.number().nullable().optional(),
})

export const updateProyectoSchema = z.object({
  nombre: z.string().optional(),
  horas_estimadas: z.number().nullable().optional(),
})
