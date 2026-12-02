import { defineModel } from '@runly/module-engine'

export default defineModel({
  key: 'proyecto',
  name: 'proyectos_demo.proyecto',
  label: 'Proyecto',
  tableName: 'proyectos_demo_proyecto',
  companyScoped: true,
  softDelete: true,
  fields: [
  {
      name: 'nombre',
      type: 'text',
      label: 'nombre',
      required: true,
  },
  {
      name: 'horas_estimadas',
      type: 'decimal',
      label: 'horas_estimadas',
  },
  {
      name: 'horas_reales',
      type: 'rollup',
      label: 'horas_reales',
      rollup: {"field":"proyecto","aggregate":"sum","source":"horas","table":"proyectos_demo_tarea"},
  },
  {
      name: 'tareas',
      type: 'rollup',
      label: 'tareas',
      rollup: {"field":"proyecto","aggregate":"count","table":"proyectos_demo_tarea"},
  },
  {
      name: 'mayor_tarea',
      type: 'rollup',
      label: 'mayor_tarea',
      rollup: {"field":"proyecto","aggregate":"max","source":"horas","table":"proyectos_demo_tarea"},
  },
  {
      name: 'avance',
      type: 'formula',
      label: 'avance',
      resultType: "number",
      formula: {"version":1,"tree":{"op":"if","args":[{"op":"gt","args":[{"field":"horas_estimadas"},{"value":0}]},{"op":"round","args":[{"op":"mul","args":[{"op":"div","args":[{"field":"horas_reales"},{"field":"horas_estimadas"}]},{"value":100}]},{"value":1}]},{"value":0}]}},
  },
  ],
  indexes: [
    { fields: ['company_id', 'nombre'], unique: false },
  ],
})
