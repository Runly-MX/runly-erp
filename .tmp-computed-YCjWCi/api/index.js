import { Hono } from 'hono'
import { createProyectoRouter } from './proyecto-routes.js'
import { createTareaRouter } from './tarea-routes.js'

export default function createProyectosDemoRouter({ prisma, requirePermission, moduleContext, cache = null }) {
  const app = new Hono()
  app.route('', createProyectoRouter({ prisma, requirePermission, moduleContext }))
  app.route('', createTareaRouter({ prisma, requirePermission, moduleContext }))
  return app
}
