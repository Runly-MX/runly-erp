// Disposable Projects demo: related tasks, rollups over them and a percentage computed from a rollup.
import { field } from './compras-demo.js'

export const proyectos = () => ({
  schemaVersion: 1, key: 'custom.proyectos_demo', name: 'Proyectos demo', version: '1.0.0', icon: 'Package', color: '#2563EB',
  pwa: { shortName: 'Proyectos', startPath: '/proyectos' },
  entities: [
    {
      key: 'proyecto', label: 'Proyecto', pluralLabel: 'Proyectos',
      fields: [
        field('nombre', 'text', { required: true }), field('horas_estimadas', 'decimal'),
        field('horas_reales', 'rollup', { rollup: { entity: 'tarea', field: 'proyecto', aggregate: 'sum', source: 'horas' } }),
        field('tareas', 'rollup', { rollup: { entity: 'tarea', field: 'proyecto', aggregate: 'count' } }),
        field('mayor_tarea', 'rollup', { rollup: { entity: 'tarea', field: 'proyecto', aggregate: 'max', source: 'horas' } }),
        field('avance', 'formula', { resultType: 'number', expression: 'IF(horas_estimadas > 0, ROUND(horas_reales / horas_estimadas * 100, 1), 0)' }),
      ],
    },
    {
      key: 'tarea', label: 'Tarea', pluralLabel: 'Tareas',
      fields: [field('titulo', 'text', { required: true }), field('horas', 'decimal'), field('proyecto', 'relation', { targetEntity: 'proyecto' })],
    },
  ],
})
