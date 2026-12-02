import { defineModel } from '@runly/module-engine'

export default defineModel({
  key: 'tarea',
  name: 'proyectos_demo.tarea',
  label: 'Tarea',
  tableName: 'proyectos_demo_tarea',
  companyScoped: true,
  softDelete: true,
  fields: [
  {
      name: 'titulo',
      type: 'text',
      label: 'titulo',
      required: true,
  },
  {
      name: 'horas',
      type: 'decimal',
      label: 'horas',
  },
  {
      name: 'proyecto',
      type: 'relation',
      label: 'proyecto',
      relatedModel: 'proyectos_demo.proyecto',
  },
  ],
  indexes: [
    { fields: ['company_id', 'titulo'], unique: false },
  ],
})
