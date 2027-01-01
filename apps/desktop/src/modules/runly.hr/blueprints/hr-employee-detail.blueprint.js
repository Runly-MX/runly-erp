const EMPLOYMENT_TYPE_OPTIONS = [
  { value: 'full_time', label: 'Tiempo completo' },
  { value: 'part_time', label: 'Medio tiempo' },
  { value: 'contractor', label: 'Contratista' },
  { value: 'intern', label: 'Becario' },
]

const STATUS_LABEL_MAP = {
  active: 'Activo',
  vacation: 'Vacaciones',
  inactive: 'Inactivo',
  terminated: 'Baja',
}

export const HR_EMPLOYEE_DETAIL = {
  key: 'hr.employee.detail',
  kind: 'DETAIL',
  schema: {
    entity: 'hrEmployee',
    component: 'RunlyDetail',
    apiPath: '/hr/employees',
    layout: 'two-column',
    hero: {
      // The screen composes it: the API only sends first and last name.
      titleField: 'fullName',
      subtitleFields: ['jobTitle', 'department'],
      statusField: 'status',
      statusMap: STATUS_LABEL_MAP,
      // Priority: own cover photo (imageField) -> first image tagged to this
      // record (imageDocsPath) -> linked user account's avatar
      // (avatarUserField, via /identity/users/:id/avatar/signed-url — a
      // user avatar isn't a company-scoped file entity, so it can't be
      // resolved the same way as the first two).
      imageField: 'profileImageFileId',
      imageDocsPath: '/files?moduleKey=runly.hr&entityType=HrEmployee&sourceEntityId=:id',
      avatarUserField: 'userProfile.id',
      fallbackIcon: 'User',
      metaChips: [
        { field: 'employeeCode', label: 'Código', icon: 'Hash' },
        { field: 'employmentType', label: 'Tipo', icon: 'Briefcase', type: 'select', options: EMPLOYMENT_TYPE_OPTIONS },
      ],
    },
    kpis: [
      { label: 'Antigüedad', field: 'tenureLabel', icon: 'Clock' },
      { label: 'Fecha de ingreso', field: 'hireDate', type: 'date', icon: 'Calendar' },
      { label: 'Fecha de baja', field: 'terminationDate', type: 'date', icon: 'Calendar' },
      { label: 'Ubicación de trabajo', field: 'workLocation', icon: 'MapPin' },
    ],
    sections: [
      {
        label: 'Datos laborales',
        icon: 'Briefcase',
        column: 'main',
        columns: 2,
        fields: [
          { field: 'jobTitle', label: 'Puesto', icon: 'Briefcase' },
          { field: 'department', label: 'Departamento', icon: 'Building2' },
          { field: 'employmentType', label: 'Tipo de contrato', icon: 'Briefcase', type: 'select', options: EMPLOYMENT_TYPE_OPTIONS },
          { field: 'workLocation', label: 'Ubicación de trabajo', icon: 'MapPin' },
          { field: 'hireDate', label: 'Fecha de ingreso', type: 'date', icon: 'Calendar' },
          { field: 'terminationDate', label: 'Fecha de baja', type: 'date', icon: 'Calendar', visibleWhen: { field: 'status', notEquals: 'active' } },
        ],
      },
      {
        label: 'Contacto',
        icon: 'Phone',
        column: 'main',
        columns: 2,
        fields: [
          { field: 'workEmail', label: 'Correo laboral', icon: 'Mail' },
          { field: 'personalEmail', label: 'Correo personal', icon: 'Mail' },
          { field: 'phone', label: 'Teléfono', icon: 'Phone' },
          { field: 'emergencyContactName', label: 'Contacto de emergencia', icon: 'Phone' },
          { field: 'emergencyContactPhone', label: 'Teléfono de emergencia', icon: 'Phone' },
        ],
      },
      {
        label: 'Notas',
        icon: 'StickyNote',
        column: 'main',
        fields: [{ field: 'notesMarkdown', label: 'Notas', type: 'markdown', icon: 'FileText' }],
      },
      {
        id: 'org-chart',
        type: 'component',
        label: 'Organigrama',
        icon: 'Users',
        column: 'main',
        tab: 'related',
        component: 'runly.hr:OrgChartSection',
      },
      {
        id: 'linked-user',
        type: 'relation-card',
        label: 'Cuenta de usuario vinculada',
        icon: 'UserCheck',
        column: 'aside',
        tab: 'summary',
        relationCard: {
          idField: 'userProfile.id',
          titleField: 'userProfile.displayName',
          subtitleFields: ['userProfile.email'],
          // A user avatar isn't a company-scoped file entity, so it's
          // resolved via /identity/users/:id/avatar/signed-url (using
          // idField's value) instead of the generic /files/:id/signed-url
          // avatarField would otherwise be sent to.
          avatarKind: 'user',
          fallbackTitle: 'Sin cuenta de usuario vinculada.',
          hrefTemplate: '/app/m/runly.identity/identity/users/:id',
          icon: 'UserCheck',
        },
      },
      {
        id: 'attachments',
        type: 'attachments',
        label: 'Archivos',
        icon: 'Paperclip',
        column: 'aside',
        attachments: {
          listPath: '/files?moduleKey=runly.hr&entityType=HrEmployee&sourceEntityId=:id',
          upload: { endpoint: '/files/upload', moduleKey: 'runly.hr', entityType: 'HrEmployee' },
          removePath: '/files/:docId',
          coverPath: '/files/:docId/cover',
          coverLabel: 'Foto de perfil',
          reorderPath: '/files/reorder',
          signedUrl: { endpointTemplate: '/files/:fileId/signed-url' },
          fields: { fileAssetId: 'id', fileName: 'originalName' },
          permissions: {
            read: 'hr.employee.read',
            create: 'hr.employee.update',
            remove: 'hr.employee.update',
            fileUpload: 'files.assets.create',
            fileRead: 'files.assets.read',
          },
        },
      },
      {
        id: 'assigned-equipment',
        type: 'component',
        label: 'Equipos asignados',
        icon: 'Boxes',
        column: 'aside',
        tab: 'related',
        component: 'runly.hr:AssignedEquipmentSection',
      },
      {
        id: 'attendance',
        type: 'component',
        label: 'Asistencia',
        icon: 'Clock',
        column: 'aside',
        tab: 'activity',
        component: 'runly.hr:AttendanceSection',
      },
      {
        id: 'history',
        type: 'component',
        label: 'Actividad',
        icon: 'History',
        column: 'aside',
        tab: 'activity',
        component: 'runly.hr:HistorySection',
      },
    ],
  },
}

export default HR_EMPLOYEE_DETAIL
