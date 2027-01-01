const GROUPS = {
  core: "Core",
  platform: "Plataforma",
  identity: "Identidad",
  profile: "Perfil",
  files: "Archivos",
  company: "Empresa",
  contacts: "Contactos",
  fleet: "Flota",
  hr: "Recursos Humanos",
  ledger: "Libro de cuentas",
  pfm: "Finanzas personales",
  website: "Sitio web",
  growth: "Growth",
  documents: "Documentos",
  audit: "Auditoría",
  activity: "Actividad",
  notifications: "Notificaciones",
  projects: "Proyectos",
  pos: "POS",
  chat: "Chat",
  inventory: "Inventario",
  purchases: "Compras",
  notes: "Notas",
  calendar: "Calendario",
  catalog: "Catálogo",
  lms: "Aprendizaje",
  bookings: "Reservaciones",
  ticketing: "Boletos",
  automations: "Automatizaciones",
};

const MODULE_LABELS = {
  core: "Core",
  identity: "Identidad",
  profile: "Perfil",
  files: "Archivos",
  company: "Empresa",
  contacts: "Contactos",
  fleet: "Flota",
  hr: "Recursos Humanos",
  ledger: "Libro de cuentas",
  pfm: "Finanzas personales",
  website: "Sitio web",
  growth: "Growth",
  documents: "Documentos",
  audit: "Auditoría",
  activity: "Actividad",
  notifications: "Notificaciones",
  projects: "Proyectos",
  pos: "POS",
  chat: "Chat",
  inventory: "Inventario",
  purchases: "Compras",
  notes: "Notas",
  calendar: "Calendario",
  catalog: "Catálogo",
  lms: "Aprendizaje",
  bookings: "Reservaciones",
  ticketing: "Boletos",
  automations: "Automatizaciones",
};

const FEATURE_LABELS = {
  general: "General",
  modules: "Módulos",
  instance: "Configuración de instancia",
  users: "Usuarios",
  roles: "Roles",
  permissions: "Permisos",
  self: "Perfil propio",
  avatar: "Avatar",
  password: "Contraseña",
  assets: "Archivos",
  profile: "Perfil de empresa",
  address: "Dirección de empresa",
  branding: "Marca visual",
  contacts: "Contactos",
  employee: "Colaboradores",
  department: "Departamentos",
  job_title: "Puestos",
  org_chart: "Organigrama",
  vehicles: "Vehículos",
  reports: "Reportes",
  drivers: "Choferes",
  catalogs: "Catálogos",
  insurance: "Seguros",
  accounts: "Cuentas",
  transactions: "Movimientos",
  categories: "Categorías",
  types: "Tipos de movimiento",
  notifications: "Notificaciones",
  leads: "Leads",
  analytics: "Analítica",
  templates: "Plantillas",
  generated: "Documentos generados",
  terminal: "Terminal",
  orders: "Órdenes",
  payments: "Pagos",
  sessions: "Sesiones de caja",
  cash: "Efectivo",
  floor: "Planos",
  stations: "Estaciones",
  settings: "Configuración",
  external: "Canales externos",
};

const ACTION_LABELS = {
  read: "Ver",
  create: "Crear",
  update: "Editar",
  delete: "Eliminar",
  access: "Acceder",
  send: "Enviar",
  manage: "Administrar",
  reverse: "Revertir",
  cancel: "Cancelar",
  export: "Exportar",
  import: "Importar",
};

export const PERMISSION_CATALOG = {
  "core.access": {
    displayNameEs: "Acceder a core",
    descriptionEs: "Permite entrar al módulo de core.",
    groupKey: "core",
    order: 10,
  },
  "core.read": {
    displayNameEs: "Ver configuración general de core",
    descriptionEs: "Permite consultar información general del sistema.",
    groupKey: "core",
    order: 20,
  },
  "core.manage": {
    displayNameEs: "Administrar configuración general de core",
    descriptionEs: "Permite gestionar ajustes generales del sistema.",
    groupKey: "core",
    order: 30,
  },
  "runly.help.read": {
    displayNameEs: "Ver ayuda del sistema",
    descriptionEs: "Permite consultar la ayuda y documentación de los módulos instalados.",
    groupKey: "core",
    order: 15,
  },
  "core.modules.read": {
    displayNameEs: "Ver catálogo de módulos de core",
    descriptionEs: "Permite consultar el catálogo administrativo de módulos.",
    groupKey: "core",
    order: 40,
  },
  "core.modules.create": {
    displayNameEs: "Instalar módulos desde core",
    descriptionEs: "Permite instalar módulos desde el catálogo administrativo.",
    groupKey: "core",
    order: 50,
  },
  "core.modules.update": {
    displayNameEs: "Actualizar estado de módulos de core",
    descriptionEs: "Permite habilitar o deshabilitar módulos existentes.",
    groupKey: "core",
    order: 60,
  },
  "core.modules.delete": {
    displayNameEs: "Desinstalar módulos desde core",
    descriptionEs: "Permite desinstalar módulos instalados.",
    groupKey: "core",
    order: 70,
  },
  "core.modules.upload": {
    displayNameEs: "Subir módulo custom (ZIP)",
    descriptionEs: "Permite subir un módulo custom como archivo ZIP al servidor.",
    groupKey: "core",
    order: 75,
  },
  "core.modules.purge": {
    displayNameEs: "Purgar módulo custom del servidor",
    descriptionEs: "Permite eliminar permanentemente un módulo custom del servidor y la base de datos.",
    groupKey: "core",
    order: 76,
  },
  "core.modules.builder": {
    displayNameEs: "Usar el Module Builder",
    descriptionEs: "Permite crear y editar módulos visuales (Module Builder): entidades, campos, vistas, navegación y permisos, sin publicarlos.",
    groupKey: "core",
    order: 77,
  },
  "core.modules.manage": {
    displayNameEs: "Administrar datos de los módulos",
    descriptionEs: "Permite ver y restaurar los respaldos previos a una actualización, eliminar campos archivados y reconstruir el índice de Conexiones.",
    groupKey: "core",
    order: 78,
  },
  "core.records.purge": {
    displayNameEs: "Eliminar definitivamente registros desactivados",
    descriptionEs: "Permite borrar para siempre registros desactivados desde la sección Desactivados de cada módulo. Reactivarlos solo requiere el permiso de desactivar de esa entidad.",
    groupKey: "core",
    order: 79,
  },
  "core.ai.company.manage": {
    displayNameEs: "Administrar la IA de la empresa",
    descriptionEs: "Permite elegir cómo usa MirAI la inteligencia artificial en la empresa activa: modo, claves propias, presupuesto, modelos y consumo. No da acceso a las claves de la instancia ni a otras empresas.",
    groupKey: "core",
    order: 85,
  },
  "core.instance.read": {
    displayNameEs: "Ver configuración de instancia",
    descriptionEs: "Permite consultar la configuración de la instancia.",
    groupKey: "core",
    order: 80,
  },
  "core.instance.create": {
    displayNameEs: "Crear configuración de instancia",
    descriptionEs: "Permite crear datos de configuración de instancia.",
    groupKey: "core",
    order: 90,
  },
  "core.instance.update": {
    displayNameEs: "Editar configuración de instancia",
    descriptionEs: "Permite actualizar la configuración de instancia.",
    groupKey: "core",
    order: 100,
  },
  "core.instance.delete": {
    displayNameEs: "Eliminar configuración de instancia",
    descriptionEs: "Permite eliminar configuración de instancia registrada.",
    groupKey: "core",
    order: 110,
  },
  "audit.read": {
    displayNameEs: "Ver auditoría del sistema",
    descriptionEs: "Permite consultar el registro técnico de cambios (bitácora). El módulo Actividad muestra una versión legible de estos eventos y se controla con sus propios permisos.",
    groupKey: "audit",
    order: 10,
  },

  "activity.access": {
    displayNameEs: "Acceder a actividad",
    descriptionEs: "Permite entrar al módulo de actividad.",
    groupKey: "activity",
    order: 10,
  },
  "activity.read": {
    displayNameEs: "Ver actividad",
    descriptionEs: "Permite consultar el feed de actividad de la empresa.",
    groupKey: "activity",
    order: 20,
  },
  "activity.publish": {
    displayNameEs: "Publicar actividad",
    descriptionEs: "Permite registrar eventos en el feed de actividad.",
    groupKey: "activity",
    order: 30,
  },
  "activity.manage": {
    displayNameEs: "Administrar actividad",
    descriptionEs: "Permite eliminar o purgar registros del feed de actividad.",
    groupKey: "activity",
    order: 40,
  },

  "notifications.access": {
    displayNameEs: "Acceder a notificaciones",
    descriptionEs: "Permite entrar al módulo de notificaciones.",
    groupKey: "notifications",
    order: 10,
  },
  "notifications.read": {
    displayNameEs: "Ver notificaciones",
    descriptionEs: "Permite consultar y marcar notificaciones personales.",
    groupKey: "notifications",
    order: 20,
  },
  "notifications.publish": {
    displayNameEs: "Publicar notificaciones",
    descriptionEs:
      "Permite emitir notificaciones para usuarios de la empresa activa.",
    groupKey: "notifications",
    order: 30,
  },
  "notifications.manage": {
    displayNameEs: "Administrar notificaciones",
    descriptionEs:
      "Permite gestionar operaciones administrativas de notificaciones.",
    groupKey: "notifications",
    order: 40,
  },

  "platform.erp.access": {
    displayNameEs: "Acceder al ERP",
    descriptionEs:
      "Permite iniciar sesión y usar la aplicación Runly ERP. Sin este permiso el usuario solo puede acceder al sitio web público.",
    groupKey: "platform",
    order: 1,
  },
  "platform.settings.manage": {
    displayNameEs: "Administrar configuración de plataforma",
    descriptionEs:
      "Permite gestionar configuración de SMTP y otros ajustes de plataforma.",
    groupKey: "platform",
    order: 10,
  },

  "identity.access": {
    displayNameEs: "Acceder a identidad",
    descriptionEs: "Permite entrar al módulo de identidad.",
    groupKey: "identity",
    order: 10,
  },
  "identity.devices.read": {
    displayNameEs: "Ver dispositivos offline",
    descriptionEs: "Permite consultar las aplicaciones locales aprovisionadas de la empresa.",
    groupKey: "identity",
    order: 92,
  },
  "identity.devices.provision": {
    displayNameEs: "Aprovisionar dispositivos offline",
    descriptionEs: "Permite vincular una aplicación local (caja, inventario) y concederle autorización offline.",
    groupKey: "identity",
    order: 93,
  },
  "identity.devices.revoke": {
    displayNameEs: "Revocar dispositivos offline",
    descriptionEs: "Permite retirar la autorización offline de un dispositivo.",
    groupKey: "identity",
    order: 94,
  },
  "identity.users.read": {
    displayNameEs: "Ver usuarios",
    descriptionEs: "Permite consultar usuarios de la instancia.",
    groupKey: "identity",
    order: 20,
  },
  "identity.users.create": {
    displayNameEs: "Crear usuarios",
    descriptionEs: "Permite registrar nuevos usuarios.",
    groupKey: "identity",
    order: 30,
  },
  "identity.users.update": {
    displayNameEs: "Editar usuarios",
    descriptionEs: "Permite actualizar datos y estado de usuarios.",
    groupKey: "identity",
    order: 40,
  },
  "identity.users.delete": {
    displayNameEs: "Eliminar usuarios",
    descriptionEs: "Permite eliminar usuarios.",
    groupKey: "identity",
    order: 50,
  },
  "identity.users.sessions.read": {
    displayNameEs: "Ver sesión de usuarios",
    descriptionEs: "Permite ver el último inicio de sesión y estado de cuenta de un usuario en Supabase.",
    groupKey: "identity",
    order: 55,
  },
  "identity.roles.read": {
    displayNameEs: "Ver roles",
    descriptionEs: "Permite consultar roles de la instancia.",
    groupKey: "identity",
    order: 60,
  },
  "identity.roles.create": {
    displayNameEs: "Crear roles",
    descriptionEs: "Permite crear roles nuevos.",
    groupKey: "identity",
    order: 70,
  },
  "identity.roles.update": {
    displayNameEs: "Editar roles",
    descriptionEs: "Permite actualizar datos y estado de roles.",
    groupKey: "identity",
    order: 80,
  },
  "identity.roles.delete": {
    displayNameEs: "Eliminar roles",
    descriptionEs: "Permite eliminar roles.",
    groupKey: "identity",
    order: 90,
  },
  "identity.permissions.read": {
    displayNameEs: "Ver permisos",
    descriptionEs: "Permite consultar el catálogo de permisos.",
    groupKey: "identity",
    order: 100,
  },
  "identity.permissions.create": {
    displayNameEs: "Crear permisos",
    descriptionEs: "Permite crear permisos.",
    groupKey: "identity",
    order: 110,
  },
  "identity.permissions.update": {
    displayNameEs: "Editar permisos",
    descriptionEs: "Permite actualizar permisos.",
    groupKey: "identity",
    order: 120,
  },
  "identity.permissions.delete": {
    displayNameEs: "Eliminar permisos",
    descriptionEs: "Permite eliminar permisos.",
    groupKey: "identity",
    order: 130,
  },
  "identity.chat_reports.read": {
    displayNameEs: "Ver reportes de chat",
    descriptionEs: "Permite ver los reportes de usuarios de chat filtrados por otros usuarios.",
    groupKey: "identity",
    order: 140,
  },
  "identity.chat_reports.manage": {
    displayNameEs: "Gestionar reportes de chat",
    descriptionEs: "Permite desestimar reportes de chat o deshabilitar al usuario reportado.",
    groupKey: "identity",
    order: 150,
  },
  "profile.self.read": {
    displayNameEs: "Ver perfil propio",
    descriptionEs: "Permite consultar su propio perfil.",
    groupKey: "profile",
    order: 10,
  },
  "profile.self.update": {
    displayNameEs: "Editar perfil propio",
    descriptionEs: "Permite actualizar su propio perfil.",
    groupKey: "profile",
    order: 20,
  },
  "profile.avatar.update": {
    displayNameEs: "Actualizar avatar propio",
    descriptionEs: "Permite cambiar su foto de perfil.",
    groupKey: "profile",
    order: 30,
  },
  "profile.password.update": {
    displayNameEs: "Actualizar contraseña propia",
    descriptionEs: "Permite cambiar su contraseña.",
    groupKey: "profile",
    order: 40,
  },

  "files.access": {
    displayNameEs: "Acceder a archivos",
    descriptionEs: "Permite entrar al módulo de archivos.",
    groupKey: "files",
    order: 10,
  },
  "files.assets.read": {
    displayNameEs: "Ver archivos",
    descriptionEs: "Permite consultar archivos y metadatos.",
    groupKey: "files",
    order: 20,
  },
  "files.assets.create": {
    displayNameEs: "Crear archivos",
    descriptionEs: "Permite subir y registrar archivos.",
    groupKey: "files",
    order: 30,
  },
  "files.assets.update": {
    displayNameEs: "Editar archivos",
    descriptionEs: "Permite renombrar o actualizar estado de archivos.",
    groupKey: "files",
    order: 40,
  },
  "files.assets.delete": {
    displayNameEs: "Eliminar archivos",
    descriptionEs: "Permite eliminar archivos.",
    groupKey: "files",
    order: 50,
  },

  "company.access": {
    displayNameEs: "Acceder a empresa",
    descriptionEs: "Permite entrar al módulo de empresa.",
    groupKey: "company",
    order: 10,
  },
  "company.profile.read": {
    displayNameEs: "Ver perfil de empresa",
    descriptionEs: "Permite consultar el perfil de la empresa.",
    groupKey: "company",
    order: 20,
  },
  "company.profile.create": {
    displayNameEs: "Crear perfil de empresa",
    descriptionEs: "Permite crear información de perfil de empresa.",
    groupKey: "company",
    order: 30,
  },
  "company.profile.update": {
    displayNameEs: "Editar perfil de empresa",
    descriptionEs: "Permite actualizar el perfil de empresa.",
    groupKey: "company",
    order: 40,
  },
  "company.profile.delete": {
    displayNameEs: "Eliminar perfil de empresa",
    descriptionEs: "Permite eliminar el perfil de empresa.",
    groupKey: "company",
    order: 50,
  },
  "company.address.read": {
    displayNameEs: "Ver dirección de empresa",
    descriptionEs: "Permite consultar la dirección de la empresa.",
    groupKey: "company",
    order: 60,
  },
  "company.address.create": {
    displayNameEs: "Crear dirección de empresa",
    descriptionEs: "Permite crear datos de dirección de empresa.",
    groupKey: "company",
    order: 70,
  },
  "company.address.update": {
    displayNameEs: "Editar dirección de empresa",
    descriptionEs: "Permite actualizar la dirección de empresa.",
    groupKey: "company",
    order: 80,
  },
  "company.address.delete": {
    displayNameEs: "Eliminar dirección de empresa",
    descriptionEs: "Permite eliminar la dirección de empresa.",
    groupKey: "company",
    order: 90,
  },
  "company.branding.read": {
    displayNameEs: "Ver marca visual de empresa",
    descriptionEs: "Permite consultar logo y colores de la empresa.",
    groupKey: "company",
    order: 100,
  },
  "company.branding.create": {
    displayNameEs: "Crear marca visual de empresa",
    descriptionEs: "Permite crear configuración de marca visual.",
    groupKey: "company",
    order: 110,
  },
  "company.branding.update": {
    displayNameEs: "Editar marca visual de empresa",
    descriptionEs: "Permite actualizar logo y colores de la empresa.",
    groupKey: "company",
    order: 120,
  },
  "company.branding.delete": {
    displayNameEs: "Eliminar marca visual de empresa",
    descriptionEs: "Permite eliminar configuración de marca visual.",
    groupKey: "company",
    order: 130,
  },
  "company.members.read": {
    displayNameEs: "Ver miembros de empresa",
    descriptionEs: "Permite consultar los usuarios que pertenecen a la empresa.",
    groupKey: "company",
    order: 140,
  },
  "company.members.manage": {
    displayNameEs: "Gestionar miembros de empresa",
    descriptionEs: "Permite agregar, quitar y cambiar el rol de los miembros de la empresa.",
    groupKey: "company",
    order: 150,
  },

  "contacts.access": {
    displayNameEs: "Acceder a contactos",
    descriptionEs: "Permite entrar al módulo de contactos.",
    groupKey: "contacts",
    order: 10,
  },
  "contacts.contacts.read": {
    displayNameEs: "Ver contactos",
    descriptionEs: "Permite consultar contactos.",
    groupKey: "contacts",
    order: 20,
  },
  "contacts.contacts.create": {
    displayNameEs: "Crear contactos",
    descriptionEs: "Permite registrar nuevos contactos.",
    groupKey: "contacts",
    order: 30,
  },
  "contacts.contacts.update": {
    displayNameEs: "Editar contactos",
    descriptionEs: "Permite actualizar datos de contactos.",
    groupKey: "contacts",
    order: 40,
  },
  "contacts.contacts.delete": {
    displayNameEs: "Eliminar contactos",
    descriptionEs: "Permite eliminar contactos.",
    groupKey: "contacts",
    order: 50,
  },
  "contacts.connections.manage": {
    displayNameEs: "Gestionar conexiones de contactos",
    descriptionEs: "Permite activar los módulos conectados a los contactos y elegir qué campos muestran, editan y buscan.",
    groupKey: "contacts",
    order: 51,
  },

  "fleet.access": {
    displayNameEs: "Acceder a flota",
    descriptionEs: "Permite entrar al módulo de flota.",
    groupKey: "fleet",
    order: 10,
  },
  "fleet.vehicles.read": {
    displayNameEs: "Ver vehículos",
    descriptionEs: "Permite consultar el listado de vehículos.",
    groupKey: "fleet",
    order: 20,
  },
  "fleet.vehicles.create": {
    displayNameEs: "Crear vehículos",
    descriptionEs: "Permite registrar nuevos vehículos.",
    groupKey: "fleet",
    order: 21,
  },
  "fleet.vehicles.update": {
    displayNameEs: "Editar vehículos",
    descriptionEs: "Permite actualizar datos de vehículos.",
    groupKey: "fleet",
    order: 22,
  },
  "fleet.vehicles.delete": {
    displayNameEs: "Desactivar vehículos",
    descriptionEs: "Permite desactivar vehículos.",
    groupKey: "fleet",
    order: 23,
  },
  "fleet.reports.read": {
    displayNameEs: "Ver reportes de flota",
    descriptionEs: "Permite consultar reportes de mantenimiento y servicio.",
    groupKey: "fleet",
    order: 30,
  },
  "fleet.reports.create": {
    displayNameEs: "Crear reportes de flota",
    descriptionEs: "Permite registrar reportes de flota.",
    groupKey: "fleet",
    order: 31,
  },
  "fleet.reports.update": {
    displayNameEs: "Editar reportes de flota",
    descriptionEs: "Permite actualizar reportes de flota.",
    groupKey: "fleet",
    order: 32,
  },
  "fleet.reports.delete": {
    displayNameEs: "Eliminar reportes de flota",
    descriptionEs: "Permite eliminar reportes de flota.",
    groupKey: "fleet",
    order: 33,
  },
  "fleet.drivers.read": {
    displayNameEs: "Ver choferes",
    descriptionEs: "Permite consultar choferes.",
    groupKey: "fleet",
    order: 40,
  },
  "fleet.drivers.create": {
    displayNameEs: "Crear choferes",
    descriptionEs: "Permite registrar choferes.",
    groupKey: "fleet",
    order: 41,
  },
  "fleet.drivers.update": {
    displayNameEs: "Editar choferes",
    descriptionEs: "Permite actualizar choferes.",
    groupKey: "fleet",
    order: 42,
  },
  "fleet.drivers.delete": {
    displayNameEs: "Desactivar choferes",
    descriptionEs: "Permite desactivar choferes.",
    groupKey: "fleet",
    order: 43,
  },
  "fleet.catalogs.read": {
    displayNameEs: "Ver catálogos de flota",
    descriptionEs: "Permite consultar catálogos de tipos, marcas y modelos.",
    groupKey: "fleet",
    order: 50,
  },
  "fleet.catalogs.create": {
    displayNameEs: "Crear catálogos de flota",
    descriptionEs: "Permite crear elementos de catálogos de flota.",
    groupKey: "fleet",
    order: 51,
  },
  "fleet.catalogs.update": {
    displayNameEs: "Editar catálogos de flota",
    descriptionEs: "Permite actualizar elementos de catálogos de flota.",
    groupKey: "fleet",
    order: 52,
  },
  "fleet.catalogs.delete": {
    displayNameEs: "Desactivar catálogos de flota",
    descriptionEs: "Permite desactivar elementos de catálogos de flota.",
    groupKey: "fleet",
    order: 53,
  },
  "fleet.insurance.read": {
    displayNameEs: "Ver pólizas de seguro",
    descriptionEs: "Permite consultar pólizas de seguro de las unidades.",
    groupKey: "fleet",
    order: 60,
  },
  "fleet.insurance.create": {
    displayNameEs: "Crear pólizas de seguro",
    descriptionEs: "Permite registrar pólizas de seguro.",
    groupKey: "fleet",
    order: 61,
  },
  "fleet.insurance.update": {
    displayNameEs: "Editar pólizas de seguro",
    descriptionEs: "Permite actualizar pólizas de seguro.",
    groupKey: "fleet",
    order: 62,
  },
  "fleet.insurance.delete": {
    displayNameEs: "Desactivar pólizas de seguro",
    descriptionEs: "Permite desactivar pólizas de seguro.",
    groupKey: "fleet",
    order: 63,
  },

  "fleet.log.read": {
    displayNameEs: "Ver la bitácora de vehículos",
    descriptionEs: "Permite ver odómetros, cargas de combustible y viajes, y descargar sus reportes.",
    groupKey: "fleet",
    order: 64,
  },
  "fleet.log.create": {
    displayNameEs: "Registrar en la bitácora",
    descriptionEs: "Permite registrar cargas, dar salida y recibir vehículos.",
    groupKey: "fleet",
    order: 65,
  },
  "fleet.log.update": {
    displayNameEs: "Corregir la bitácora",
    descriptionEs: "Permite corregir registros de la bitácora.",
    groupKey: "fleet",
    order: 66,
  },
  "fleet.log.delete": {
    displayNameEs: "Eliminar registros de la bitácora",
    descriptionEs: "Permite eliminar registros de la bitácora.",
    groupKey: "fleet",
    order: 67,
  },

  "hr.access": {
    displayNameEs: "Acceder a recursos humanos",
    descriptionEs: "Permite entrar al módulo de recursos humanos.",
    groupKey: "hr",
    order: 10,
  },
  "hr.employee.read": {
    displayNameEs: "Ver colaboradores",
    descriptionEs: "Permite consultar colaboradores.",
    groupKey: "hr",
    order: 20,
  },
  "hr.employee.create": {
    displayNameEs: "Crear colaboradores",
    descriptionEs: "Permite registrar colaboradores.",
    groupKey: "hr",
    order: 21,
  },
  "hr.employee.update": {
    displayNameEs: "Editar colaboradores",
    descriptionEs: "Permite actualizar colaboradores.",
    groupKey: "hr",
    order: 22,
  },
  "hr.employee.delete": {
    displayNameEs: "Eliminar colaboradores",
    descriptionEs: "Permite desactivar o eliminar colaboradores.",
    groupKey: "hr",
    order: 23,
  },
  "hr.connections.manage": {
    displayNameEs: "Gestionar conexiones de colaboradores",
    descriptionEs: "Permite activar los módulos conectados a los colaboradores y elegir qué campos muestran, editan y buscan.",
    groupKey: "hr",
    order: 24,
  },
  "hr.department.read": {
    displayNameEs: "Ver departamentos",
    descriptionEs: "Permite consultar departamentos.",
    groupKey: "hr",
    order: 30,
  },
  "hr.department.create": {
    displayNameEs: "Crear departamentos",
    descriptionEs: "Permite crear departamentos.",
    groupKey: "hr",
    order: 31,
  },
  "hr.department.update": {
    displayNameEs: "Editar departamentos",
    descriptionEs: "Permite actualizar departamentos.",
    groupKey: "hr",
    order: 32,
  },
  "hr.department.delete": {
    displayNameEs: "Eliminar departamentos",
    descriptionEs: "Permite eliminar departamentos.",
    groupKey: "hr",
    order: 33,
  },
  "hr.job_title.read": {
    displayNameEs: "Ver puestos",
    descriptionEs: "Permite consultar puestos.",
    groupKey: "hr",
    order: 40,
  },
  "hr.job_title.create": {
    displayNameEs: "Crear puestos",
    descriptionEs: "Permite crear puestos.",
    groupKey: "hr",
    order: 41,
  },
  "hr.job_title.update": {
    displayNameEs: "Editar puestos",
    descriptionEs: "Permite actualizar puestos.",
    groupKey: "hr",
    order: 42,
  },
  "hr.job_title.delete": {
    displayNameEs: "Eliminar puestos",
    descriptionEs: "Permite eliminar puestos.",
    groupKey: "hr",
    order: 43,
  },
  "hr.org_chart.read": {
    displayNameEs: "Ver organigrama",
    descriptionEs: "Permite consultar organigrama.",
    groupKey: "hr",
    order: 50,
  },
  "hr.org_chart.create": {
    displayNameEs: "Crear organigrama",
    descriptionEs: "Permite crear elementos del organigrama.",
    groupKey: "hr",
    order: 51,
  },
  "hr.org_chart.update": {
    displayNameEs: "Editar organigrama",
    descriptionEs: "Permite actualizar elementos del organigrama.",
    groupKey: "hr",
    order: 52,
  },
  "hr.org_chart.delete": {
    displayNameEs: "Eliminar organigrama",
    descriptionEs: "Permite eliminar elementos del organigrama.",
    groupKey: "hr",
    order: 53,
  },

  "ledger.accounts.read": {
    displayNameEs: "Ver cuentas",
    descriptionEs: "Permite consultar cuentas del libro de cuentas.",
    groupKey: "ledger",
    order: 10,
  },
  "ledger.accounts.create": {
    displayNameEs: "Crear cuentas",
    descriptionEs: "Permite crear cuentas en el libro de cuentas.",
    groupKey: "ledger",
    order: 11,
  },
  "ledger.accounts.update": {
    displayNameEs: "Editar cuentas",
    descriptionEs: "Permite actualizar cuentas del libro de cuentas.",
    groupKey: "ledger",
    order: 12,
  },
  "ledger.accounts.delete": {
    displayNameEs: "Desactivar cuentas",
    descriptionEs: "Permite desactivar cuentas del libro de cuentas.",
    groupKey: "ledger",
    order: 13,
  },
  "ledger.transactions.read": {
    displayNameEs: "Ver movimientos",
    descriptionEs: "Permite consultar movimientos por cuenta.",
    groupKey: "ledger",
    order: 20,
  },
  "ledger.transactions.create": {
    displayNameEs: "Crear movimientos",
    descriptionEs: "Permite registrar movimientos en una cuenta.",
    groupKey: "ledger",
    order: 21,
  },
  "ledger.transactions.update": {
    displayNameEs: "Editar movimientos",
    descriptionEs: "Permite actualizar movimientos registrados.",
    groupKey: "ledger",
    order: 22,
  },
  "ledger.transactions.delete": {
    displayNameEs: "Desactivar movimientos",
    descriptionEs: "Permite desactivar movimientos registrados.",
    groupKey: "ledger",
    order: 23,
  },
  "ledger.export": {
    displayNameEs: "Exportar movimientos",
    descriptionEs: "Permite exportar movimientos del libro de cuentas.",
    groupKey: "ledger",
    order: 30,
  },
  "ledger.import": {
    displayNameEs: "Importar movimientos",
    descriptionEs: "Permite importar movimientos al libro de cuentas.",
    groupKey: "ledger",
    order: 31,
  },
  "ledger.categories.read": {
    displayNameEs: "Ver categorías",
    descriptionEs: "Permite consultar categorías de movimientos (necesario para clasificar en el registro).",
    groupKey: "ledger",
    order: 39,
  },
  "ledger.categories.manage": {
    displayNameEs: "Administrar categorías",
    descriptionEs: "Permite gestionar categorías de movimientos.",
    groupKey: "ledger",
    order: 40,
  },
  "ledger.types.read": {
    displayNameEs: "Ver tipos de movimiento",
    descriptionEs: "Permite consultar tipos de movimiento (necesario para clasificar en el registro).",
    groupKey: "ledger",
    order: 42,
  },
  "ledger.types.manage": {
    displayNameEs: "Administrar tipos de movimiento",
    descriptionEs: "Permite gestionar tipos de movimiento.",
    groupKey: "ledger",
    order: 41,
  },
  "ledger.groups.read": {
    displayNameEs: "Ver grupos",
    descriptionEs: "Permite ver grupos y sus cuentas en el libro de cuentas.",
    groupKey: "ledger",
    order: 50,
  },
  "ledger.groups.write": {
    displayNameEs: "Gestionar grupos",
    descriptionEs: "Permite crear y administrar grupos en el libro de cuentas.",
    groupKey: "ledger",
    order: 51,
  },
  "ledger.members.write": {
    displayNameEs: "Gestionar colaboradores",
    descriptionEs: "Permite invitar y remover colaboradores de cuentas y grupos.",
    groupKey: "ledger",
    order: 52,
  },

  "pfm.wallets.read": {
    displayNameEs: "Ver carteras",
    descriptionEs: "Permite consultar carteras de finanzas personales.",
    groupKey: "pfm",
    order: 10,
  },
  "pfm.wallets.create": {
    displayNameEs: "Crear carteras",
    descriptionEs: "Permite crear carteras de finanzas personales.",
    groupKey: "pfm",
    order: 11,
  },
  "pfm.wallets.update": {
    displayNameEs: "Editar carteras",
    descriptionEs: "Permite actualizar carteras de finanzas personales.",
    groupKey: "pfm",
    order: 12,
  },
  "pfm.wallets.delete": {
    displayNameEs: "Desactivar carteras",
    descriptionEs: "Permite desactivar carteras de finanzas personales.",
    groupKey: "pfm",
    order: 13,
  },
  "pfm.movements.read": {
    displayNameEs: "Ver movimientos",
    descriptionEs: "Permite consultar movimientos de finanzas personales.",
    groupKey: "pfm",
    order: 20,
  },
  "pfm.movements.create": {
    displayNameEs: "Crear movimientos",
    descriptionEs: "Permite registrar movimientos de finanzas personales.",
    groupKey: "pfm",
    order: 21,
  },
  "pfm.movements.update": {
    displayNameEs: "Editar movimientos",
    descriptionEs: "Permite actualizar movimientos de finanzas personales.",
    groupKey: "pfm",
    order: 22,
  },
  "pfm.movements.delete": {
    displayNameEs: "Desactivar movimientos",
    descriptionEs: "Permite desactivar movimientos de finanzas personales.",
    groupKey: "pfm",
    order: 23,
  },
  "pfm.categories.read": {
    displayNameEs: "Ver categorías",
    descriptionEs: "Permite consultar categorías de gasto e ingreso.",
    groupKey: "pfm",
    order: 30,
  },
  "pfm.categories.manage": {
    displayNameEs: "Administrar categorías",
    descriptionEs: "Permite crear y administrar categorías personales.",
    groupKey: "pfm",
    order: 31,
  },
  "pfm.recurring.read": {
    displayNameEs: "Ver cargos recurrentes",
    descriptionEs: "Permite consultar reglas de cargos recurrentes.",
    groupKey: "pfm",
    order: 40,
  },
  "pfm.recurring.manage": {
    displayNameEs: "Administrar cargos recurrentes",
    descriptionEs: "Permite crear y administrar reglas de cargos recurrentes.",
    groupKey: "pfm",
    order: 41,
  },
  "pfm.receipts.read": {
    displayNameEs: "Ver tickets",
    descriptionEs: "Permite consultar tickets subidos.",
    groupKey: "pfm",
    order: 50,
  },
  "pfm.receipts.manage": {
    displayNameEs: "Administrar tickets",
    descriptionEs: "Permite subir y procesar tickets.",
    groupKey: "pfm",
    order: 51,
  },
  "pfm.members.manage": {
    displayNameEs: "Gestionar colaboradores de carteras",
    descriptionEs: "Permite invitar y remover colaboradores de una cartera.",
    groupKey: "pfm",
    order: 60,
  },
  "pfm.budgets.manage": {
    displayNameEs: "Administrar presupuestos",
    descriptionEs: "Permite crear y administrar presupuestos por categoría.",
    groupKey: "pfm",
    order: 55,
  },
  "pfm.goals.manage": {
    displayNameEs: "Administrar metas de ahorro",
    descriptionEs: "Permite crear y administrar metas de ahorro.",
    groupKey: "pfm",
    order: 56,
  },
  "pfm.assistant.use": {
    displayNameEs: "Usar el asistente de finanzas",
    descriptionEs: "Permite conversar con el asistente de IA sobre las finanzas propias. (obsoleto: usa MirAI)",
    groupKey: "pfm",
    order: 65,
  },

  // runly.website
  "website.access": {
    displayNameEs: "Acceso al Sitio web",
    descriptionEs: "Permite acceder al módulo de sitio web.",
    groupKey: "website",
    order: 1,
  },
  "website.site.read": {
    displayNameEs: "Ver configuración del sitio",
    descriptionEs: "Permite ver la configuración del sitio web.",
    groupKey: "website",
    order: 2,
  },
  "website.site.update": {
    displayNameEs: "Editar configuración del sitio",
    descriptionEs: "Permite editar la configuración del sitio web.",
    groupKey: "website",
    order: 3,
  },
  "website.accounts.read": {
    displayNameEs: "Ver cuentas de clientes",
    descriptionEs: "Permite ver las cuentas que los visitantes crean en los sitios publicados.",
    groupKey: "website",
    order: 4,
  },
  "website.accounts.manage": {
    displayNameEs: "Gestionar cuentas de clientes",
    descriptionEs: "Permite activar las cuentas del sitio, desactivar cuentas y cerrar sus sesiones.",
    groupKey: "website",
    order: 5,
  },
  "website.orders.read": {
    displayNameEs: "Ver pedidos de la tienda",
    descriptionEs: "Permite ver los pedidos que los visitantes hacen en los sitios publicados.",
    groupKey: "website",
    order: 6,
  },
  "website.orders.manage": {
    displayNameEs: "Gestionar pedidos de la tienda",
    descriptionEs: "Permite verificar pagos, preparar y entregar pedidos, cancelarlos y atender solicitudes de clientes.",
    groupKey: "website",
    order: 7,
  },
  "website.orders.refund": {
    displayNameEs: "Reembolsar pedidos de la tienda",
    descriptionEs: "Permite emitir reembolsos totales o parciales con el proveedor de pagos.",
    groupKey: "website",
    order: 7,
  },
  "website.commerce.manage": {
    displayNameEs: "Configurar la tienda",
    descriptionEs: "Permite configurar cupones, envíos, existencias, pagos y servicios publicados del sitio.",
    groupKey: "website",
    order: 7,
  },
  "website.domains.manage": {
    displayNameEs: "Gestionar nombres de sitios", descriptionEs: "Permite asignar y cambiar los nombres de dominio de los sitios publicados.", groupKey: "website", order: 8,
  },
  "website.forms.read": {
    displayNameEs: "Ver formularios", descriptionEs: "Permite ver los formularios de los sitios web.", groupKey: "website", order: 9,
  },
  "website.forms.create": {
    displayNameEs: "Crear formularios", descriptionEs: "Permite crear formularios en los sitios web.", groupKey: "website", order: 10,
  },
  "website.forms.update": {
    displayNameEs: "Editar formularios", descriptionEs: "Permite modificar los formularios de los sitios web.", groupKey: "website", order: 11,
  },
  "website.forms.delete": {
    displayNameEs: "Desactivar formularios", descriptionEs: "Permite desactivar formularios de los sitios web.", groupKey: "website", order: 12,
  },
  "website.submissions.read": {
    displayNameEs: "Ver respuestas de formularios", descriptionEs: "Permite ver las respuestas que los visitantes envían en los formularios.", groupKey: "website", order: 13,
  },
  "website.submissions.delete": {
    displayNameEs: "Gestionar retención de respuestas", descriptionEs: "Permite eliminar respuestas de formularios y administrar su retención.", groupKey: "website", order: 14,
  },
  "website.pages.read": {
    displayNameEs: "Ver páginas",
    descriptionEs: "Permite ver las páginas del sitio web.",
    groupKey: "website",
    order: 4,
  },
  "website.pages.create": {
    displayNameEs: "Crear páginas",
    descriptionEs: "Permite crear nuevas páginas en el sitio web.",
    groupKey: "website",
    order: 5,
  },
  "website.pages.update": {
    displayNameEs: "Editar páginas",
    descriptionEs: "Permite editar el contenido de las páginas.",
    groupKey: "website",
    order: 6,
  },
  "website.pages.publish": {
    displayNameEs: "Publicar páginas",
    descriptionEs:
      "Permite publicar páginas para que sean visibles publicamente.",
    groupKey: "website",
    order: 7,
  },
  "website.pages.delete": {
    displayNameEs: "Eliminar páginas",
    descriptionEs: "Permite eliminar páginas del sitio web.",
    groupKey: "website",
    order: 8,
  },
  "website.theme.read": {
    displayNameEs: "Ver temas",
    descriptionEs: "Permite ver los temas del sitio web.",
    groupKey: "website",
    order: 9,
  },
  "website.theme.update": {
    displayNameEs: "Editar temas",
    descriptionEs: "Permite editar el tema del sitio web.",
    groupKey: "website",
    order: 10,
  },
  "website.menus.read": {
    displayNameEs: "Ver menús",
    descriptionEs: "Permite ver los menús de navegación.",
    groupKey: "website",
    order: 11,
  },
  "website.menus.update": {
    displayNameEs: "Editar menús",
    descriptionEs: "Permite editar los menús de navegación.",
    groupKey: "website",
    order: 12,
  },
  "website.dist.upload": {
    displayNameEs: "Subir build del sitio",
    descriptionEs: "Permite subir y eliminar el dist/ compilado del sitio público.",
    groupKey: "website",
    order: 13,
  },

  "growth.access": {
    displayNameEs: "Acceder a Growth",
    descriptionEs: "Permite acceder al módulo de Growth.",
    groupKey: "growth",
    order: 1,
  },
  "growth.leads.read": {
    displayNameEs: "Ver leads",
    descriptionEs: "Permite consultar los leads capturados por el sitio web.",
    groupKey: "growth",
    order: 10,
  },
  "growth.leads.create": {
    displayNameEs: "Crear leads",
    descriptionEs: "Permite registrar leads manualmente.",
    groupKey: "growth",
    order: 11,
  },
  "growth.leads.update": {
    displayNameEs: "Editar leads",
    descriptionEs: "Permite actualizar datos y seguimiento de leads.",
    groupKey: "growth",
    order: 12,
  },
  "growth.leads.delete": {
    displayNameEs: "Desactivar leads",
    descriptionEs: "Permite desactivar leads.",
    groupKey: "growth",
    order: 13,
  },
  "growth.leads.assign": {
    displayNameEs: "Asignar leads",
    descriptionEs: "Permite cambiar el responsable de un lead.",
    groupKey: "growth",
    order: 14,
  },
  "growth.leads.convert": {
    displayNameEs: "Convertir leads",
    descriptionEs: "Permite convertir un lead en contacto.",
    groupKey: "growth",
    order: 15,
  },
  "growth.analytics.read": {
    displayNameEs: "Ver analítica web",
    descriptionEs: "Permite consultar métricas del storefront.",
    groupKey: "growth",
    order: 20,
  },
  "growth.analytics.export": {
    displayNameEs: "Exportar analítica web",
    descriptionEs: "Permite exportar métricas del storefront.",
    groupKey: "growth",
    order: 21,
  },
  "growth.properties.manage": {
    displayNameEs: "Gestionar sitios conectados",
    descriptionEs: "Permite conectar, renombrar y desactivar sitios rastreados por Growth.",
    groupKey: "growth",
    order: 22,
  },
  "growth.forms.read": {
    displayNameEs: "Ver formularios",
    descriptionEs: "Permite consultar formularios y sus envios en Growth.",
    groupKey: "growth",
    order: 23,
  },
  "growth.forms.create": {
    displayNameEs: "Crear formularios",
    descriptionEs: "Permite crear formularios en Growth.",
    groupKey: "growth",
    order: 24,
  },
  "growth.forms.update": {
    displayNameEs: "Editar formularios",
    descriptionEs: "Permite editar campos y configuración de formularios en Growth.",
    groupKey: "growth",
    order: 25,
  },
  "growth.forms.delete": {
    displayNameEs: "Eliminar formularios",
    descriptionEs: "Permite eliminar formularios y envios en Growth.",
    groupKey: "growth",
    order: 26,
  },

  "documents.access": {
    displayNameEs: "Acceder a Documentos",
    descriptionEs: "Permite acceder al módulo de documentos.",
    groupKey: "documents",
    order: 1,
  },
  "documents.templates.read": {
    displayNameEs: "Ver plantillas",
    descriptionEs: "Permite consultar plantillas de documentos.",
    groupKey: "documents",
    order: 10,
  },
  "documents.templates.create": {
    displayNameEs: "Crear plantillas",
    descriptionEs: "Permite crear plantillas de documentos.",
    groupKey: "documents",
    order: 11,
  },
  "documents.templates.update": {
    displayNameEs: "Editar plantillas",
    descriptionEs: "Permite editar plantillas y sus versiones.",
    groupKey: "documents",
    order: 12,
  },
  "documents.templates.delete": {
    displayNameEs: "Desactivar plantillas",
    descriptionEs: "Permite desactivar plantillas de documentos.",
    groupKey: "documents",
    order: 13,
  },
  "documents.templates.publish": {
    displayNameEs: "Publicar plantillas",
    descriptionEs: "Permite publicar versiones de plantillas.",
    groupKey: "documents",
    order: 14,
  },
  "documents.generated.read": {
    displayNameEs: "Ver documentos generados",
    descriptionEs: "Permite consultar documentos generados.",
    groupKey: "documents",
    order: 20,
  },
  "documents.generated.create": {
    displayNameEs: "Generar documentos",
    descriptionEs: "Permite generar documentos desde plantillas publicadas.",
    groupKey: "documents",
    order: 21,
  },
  "documents.generated.delete": {
    displayNameEs: "Eliminar documentos generados",
    descriptionEs: "Permite desactivar documentos generados.",
    groupKey: "documents",
    order: 22,
  },

  "pos.access": {
    displayNameEs: "Acceder a POS",
    descriptionEs: "Permite entrar al módulo POS.",
    groupKey: "pos",
    order: 10,
  },
  "pos.terminal.use": {
    displayNameEs: "Usar terminal POS",
    descriptionEs: "Permite operar la terminal táctil del punto de venta.",
    groupKey: "pos",
    order: 20,
  },
  "pos.orders.read": {
    displayNameEs: "Ver órdenes POS",
    descriptionEs: "Permite consultar órdenes del punto de venta.",
    groupKey: "pos",
    order: 30,
  },
  "pos.orders.create": {
    displayNameEs: "Crear órdenes POS",
    descriptionEs: "Permite crear órdenes desde POS.",
    groupKey: "pos",
    order: 40,
  },
  "pos.orders.update": {
    displayNameEs: "Editar órdenes POS",
    descriptionEs: "Permite modificar órdenes abiertas y sus líneas.",
    groupKey: "pos",
    order: 50,
  },
  "pos.orders.cancel": {
    displayNameEs: "Cancelar órdenes POS",
    descriptionEs: "Permite cancelar órdenes del punto de venta.",
    groupKey: "pos",
    order: 60,
  },
  "pos.refunds.create": {
    displayNameEs: "Registrar devoluciones POS",
    descriptionEs: "Permite devolver pagos y consumo con motivo y auditoría.",
    groupKey: "pos",
    order: 71,
  },
  "pos.sales.cancel": {
    displayNameEs: "Cancelar ventas confirmadas POS",
    descriptionEs: "Permite cancelar una venta confirmada conservando su folio, con motivo y compensación de caja e inventario.",
    groupKey: "pos",
    order: 71,
  },
  "pos.print.exception": {
    displayNameEs: "Autorizar excepciones de impresión POS",
    descriptionEs: "Permite registrar, con motivo y auditoría, que un comprobante de impresión obligatoria no se imprimirá. No se asigna a ningún rol automáticamente; las cajas sin conexión lo reciben al reemitir su concesión.",
    groupKey: "pos",
    order: 71,
  },
  "pos.receipts.reprint": {
    displayNameEs: "Reimprimir comprobantes POS",
    descriptionEs: "Permite imprimir nuevas copias de un comprobante ya emitido. Consultarlo no concede este permiso. No se asigna a ningún rol automáticamente: asígnalo explícitamente y vuelve a emitir las concesiones de las cajas sin conexión para que lo reciban.",
    groupKey: "pos",
    order: 71,
  },
  "pos.discounts.apply": {
    displayNameEs: "Autorizar descuentos POS",
    descriptionEs: "Permite aplicar descuentos auditados por línea.",
    groupKey: "pos",
    order: 72,
  },
  "pos.payments.create": {
    displayNameEs: "Registrar pagos POS",
    descriptionEs: "Permite registrar pagos y cobros de órdenes POS.",
    groupKey: "pos",
    order: 70,
  },
  "pos.sessions.read": {
    displayNameEs: "Ver sesiones de caja",
    descriptionEs: "Permite consultar sesiones y cortes de caja POS.",
    groupKey: "pos",
    order: 80,
  },
  "pos.sessions.manage": {
    displayNameEs: "Abrir y cerrar cajas",
    descriptionEs: "Permite abrir y cerrar sesiones de caja POS.",
    groupKey: "pos",
    order: 90,
  },
  "pos.cash.manage": {
    displayNameEs: "Gestionar efectivo POS",
    descriptionEs: "Permite registrar entradas y salidas de efectivo.",
    groupKey: "pos",
    order: 100,
  },
  "pos.floor.read": {
    displayNameEs: "Ver planos POS",
    descriptionEs: "Permite consultar planos, zonas y mesas.",
    groupKey: "pos",
    order: 110,
  },
  "pos.floor.manage": {
    displayNameEs: "Gestionar planos POS",
    descriptionEs: "Permite crear y publicar planos, zonas y mesas.",
    groupKey: "pos",
    order: 120,
  },
  "pos.stations.read": {
    displayNameEs: "Ver estaciones de preparación",
    descriptionEs: "Permite consultar estaciones y tickets de preparación.",
    groupKey: "pos",
    order: 130,
  },
  "pos.stations.manage": {
    displayNameEs: "Gestionar estaciones de preparación",
    descriptionEs: "Permite administrar estaciones y estados de tickets.",
    groupKey: "pos",
    order: 140,
  },
  "pos.settings.manage": {
    displayNameEs: "Gestionar configuración POS",
    descriptionEs: "Permite configurar puntos de venta, terminales, impuestos y métodos de pago.",
    groupKey: "pos",
    order: 150,
  },
  "pos.external.manage": {
    displayNameEs: "Gestionar canales externos POS",
    descriptionEs: "Permite administrar integraciones futuras con canales externos de pedidos.",
    groupKey: "pos",
    order: 160,
  },
  "pos.caja.read": {
    displayNameEs: "Ver puesto de caja",
    descriptionEs: "Permite consultar el puesto de caja, sesiones y cortes de mesero.",
    groupKey: "pos",
    order: 170,
  },
  "pos.caja.operate": {
    displayNameEs: "Cobrar y registrar movimientos en caja",
    descriptionEs: "Permite cobrar órdenes y registrar movimientos de efectivo desde el puesto de caja.",
    groupKey: "pos",
    order: 180,
  },
  "pos.caja.close": {
    displayNameEs: "Cerrar caja y recibir cortes",
    descriptionEs: "Permite cerrar sesiones de caja y recibir entregas de cortes de mesero.",
    groupKey: "pos",
    order: 190,
  },
  "pos.comandas.read": {
    displayNameEs: "Ver puesto de comandero",
    descriptionEs: "Permite consultar el puesto de comandero y sus comandas.",
    groupKey: "pos",
    order: 200,
  },
  "pos.comandas.create": {
    displayNameEs: "Tomar y editar comandas",
    descriptionEs: "Permite tomar y editar comandas desde el puesto de comandero.",
    groupKey: "pos",
    order: 210,
  },
  "pos.comandas.charge": {
    displayNameEs: "Cobrar en mesa",
    descriptionEs: "Permite cobrar en mesa y abrir cortes de mesero.",
    groupKey: "pos",
    order: 220,
  },
  "pos.cocina.read": {
    displayNameEs: "Ver tablero de cocina",
    descriptionEs: "Permite consultar el tablero de cocina y sus comandas.",
    groupKey: "pos",
    order: 230,
  },
  "pos.cocina.operate": {
    displayNameEs: "Marcar comandas listas",
    descriptionEs: "Permite marcar comandas como listas desde el tablero de cocina.",
    groupKey: "pos",
    order: 240,
  },
  "pos.admin.read": {
    displayNameEs: "Ver administración POS",
    descriptionEs: "Permite consultar la administración del módulo POS.",
    groupKey: "pos",
    order: 250,
  },
  "pos.admin.update": {
    displayNameEs: "Editar configuración POS",
    descriptionEs: "Permite editar la configuración del módulo POS desde administración.",
    groupKey: "pos",
    order: 260,
  },
  "pos.receiptDesign.view": {
    displayNameEs: "Ver diseños de comprobante",
    descriptionEs: "Permite consultar las plantillas de comprobante y sus versiones.",
    groupKey: "pos",
    order: 270,
  },
  "pos.receiptDesign.create": {
    displayNameEs: "Crear diseños de comprobante",
    descriptionEs: "Permite crear plantillas desde un diseño base o duplicando otra.",
    groupKey: "pos",
    order: 275,
  },
  "pos.receiptDesign.edit": {
    displayNameEs: "Editar diseños de comprobante",
    descriptionEs: "Permite editar el borrador de una plantilla de comprobante.",
    groupKey: "pos",
    order: 280,
  },
  "pos.receiptDesign.publish": {
    displayNameEs: "Publicar diseños de comprobante",
    descriptionEs: "Permite publicar una nueva versión inmutable de una plantilla.",
    groupKey: "pos",
    order: 285,
  },
  "pos.receiptDesign.assign": {
    displayNameEs: "Asignar diseños de comprobante",
    descriptionEs: "Permite asignar plantillas publicadas a la empresa, sucursales y cajas.",
    groupKey: "pos",
    order: 290,
  },
  "pos.receiptDesign.archive": {
    displayNameEs: "Archivar diseños de comprobante",
    descriptionEs: "Permite archivar plantillas que no están asignadas.",
    groupKey: "pos",
    order: 295,
  },
  "pos.receiptDesign.import": {
    displayNameEs: "Importar diseños de comprobante",
    descriptionEs: "Permite importar plantillas de comprobante como borrador.",
    groupKey: "pos",
    order: 300,
  },
  "pos.receiptDesign.export": {
    displayNameEs: "Exportar diseños de comprobante",
    descriptionEs: "Permite descargar una plantilla de comprobante sin datos privados.",
    groupKey: "pos",
    order: 305,
  },
  "pos.receiptDesign.testPrint": {
    displayNameEs: "Imprimir prueba de diseño",
    descriptionEs: "Permite imprimir una prueba de la plantilla en la caja, sin venta ni folio.",
    groupKey: "pos",
    order: 310,
  },
  "pos.analytics.read": {
    displayNameEs: "Ver analítica comercial POS",
    descriptionEs: "Permite consultar ventas, transacciones, devoluciones, cancelaciones, caja e inventario en la analítica POS.",
    groupKey: "pos",
    order: 320,
  },
  "pos.analytics.costs": {
    displayNameEs: "Ver costos y rentabilidad POS",
    descriptionEs: "Permite ver costos, utilidad bruta y margen en la analítica POS.",
    groupKey: "pos",
    order: 330,
  },
  "pos.analytics.export": {
    displayNameEs: "Exportar analítica POS",
    descriptionEs: "Permite exportar los reportes de analítica POS a CSV y Excel.",
    groupKey: "pos",
    order: 340,
  },
  "pos.analytics.all": {
    displayNameEs: "Ver analítica de todas las sucursales y operadores",
    descriptionEs: "Sin este permiso la analítica solo muestra las operaciones propias del usuario.",
    groupKey: "pos",
    order: 350,
  },
  "pos.costs.manage": {
    displayNameEs: "Administrar costos de productos POS",
    descriptionEs: "Permite registrar costos históricos de productos para calcular utilidad.",
    groupKey: "pos",
    order: 360,
  },
  "pos.customers.read": {
    displayNameEs: "Ver clientes del POS",
    descriptionEs: "Permite consultar clientes, su historial de compras, saldo y puntos.",
    groupKey: "pos",
    order: 370,
  },
  "pos.customers.manage": {
    displayNameEs: "Administrar clientes del POS",
    descriptionEs: "Permite definir lista de precios, límite y días de crédito y la configuración de puntos.",
    groupKey: "pos",
    order: 380,
  },
  "pos.credit.collect": {
    displayNameEs: "Cobrar abonos de clientes",
    descriptionEs: "Permite registrar abonos a la cuenta por cobrar de un cliente.",
    groupKey: "pos",
    order: 390,
  },
  "pos.payments.verify": {
    displayNameEs: "Verificar transferencias y conciliar tarjetas",
    descriptionEs: "Permite confirmar o rechazar transferencias contra el banco, conciliar pagos con tarjeta contra el lote de la terminal y liberar autorizaciones de crédito o puntos sin venta.",
    groupKey: "pos",
    order: 395,
  },

  "canvas.access": {
    displayNameEs: "Acceder a Canvas", descriptionEs: "Permite abrir el módulo Runly Canvas.", groupKey: "canvas", order: 10,
  },
  "studio.view": {
    displayNameEs: "Ver mis diseños", descriptionEs: "Permite abrir los diseños propios de Runly Studio en la empresa activa.", groupKey: "studio", order: 10,
  },
  "studio.templates.manage": {
    displayNameEs: "Administrar mis plantillas", descriptionEs: "Permite crear, editar y retirar plantillas personales propias.", groupKey: "studio", order: 40,
  },
  "studio.templates.publish": {
    displayNameEs: "Publicar plantillas de empresa", descriptionEs: "Permite publicar y administrar plantillas empresariales, incluidas las de otros propietarios.", groupKey: "studio", order: 50,
  },
  "studio.create": {
    displayNameEs: "Crear diseños", descriptionEs: "Permite crear diseños y usar plantillas originales.", groupKey: "studio", order: 20,
  },
  "studio.edit": {
    displayNameEs: "Editar mis diseños", descriptionEs: "Permite guardar cambios en los diseños propios.", groupKey: "studio", order: 30,
  },
  "canvas.view": {
    displayNameEs: "Ver Boards", descriptionEs: "Permite ver Boards donde el usuario participa.", groupKey: "canvas", order: 20,
  },
  "canvas.create": {
    displayNameEs: "Crear Boards", descriptionEs: "Permite crear nuevos Boards.", groupKey: "canvas", order: 30,
  },
  "canvas.edit": {
    displayNameEs: "Editar Boards", descriptionEs: "Permite editar Boards con rol suficiente.", groupKey: "canvas", order: 40,
  },
  "canvas.delete": {
    displayNameEs: "Archivar Boards", descriptionEs: "Permite archivar Boards propios.", groupKey: "canvas", order: 50,
  },
  "canvas.share": {
    displayNameEs: "Compartir Boards", descriptionEs: "Permite administrar colaboradores de un Board.", groupKey: "canvas", order: 60,
  },
  "canvas.comment": {
    displayNameEs: "Comentar en Boards", descriptionEs: "Permite añadir comentarios en Canvas.", groupKey: "canvas", order: 70,
  },
  "canvas.manage": {
    displayNameEs: "Administrar Canvas", descriptionEs: "Permite administrar configuración de Canvas.", groupKey: "canvas", order: 80,
  },
  "canvas.version.view": {
    displayNameEs: "Ver versiones de Boards", descriptionEs: "Permite consultar snapshots de Boards.", groupKey: "canvas", order: 90,
  },
  "canvas.version.create": {
    displayNameEs: "Crear versiones de Boards", descriptionEs: "Permite crear snapshots explícitos.", groupKey: "canvas", order: 100,
  },
  "canvas.version.restore": {
    displayNameEs: "Restaurar versiones de Boards", descriptionEs: "Permite restaurar snapshots de Boards.", groupKey: "canvas", order: 110,
  },

  "attendance.access": {
    displayNameEs: "Acceder a Asistencia", descriptionEs: "Permite abrir el módulo de Asistencia.", groupKey: "attendance", order: 10,
  },
  "attendance.view": {
    displayNameEs: "Ver asistencia y reportes", descriptionEs: "Permite consultar checadas, presencia, horas y cumplimiento.", groupKey: "attendance", order: 20,
  },
  "attendance.people.manage": {
    displayNameEs: "Administrar personas y credenciales", descriptionEs: "Permite dar de alta personal, PIN, tarjetas e invitaciones de llave de teléfono.", groupKey: "attendance", order: 30,
  },
  "attendance.punch.manage": {
    displayNameEs: "Registrar y anular checadas", descriptionEs: "Permite capturar checadas manuales y anular checadas existentes.", groupKey: "attendance", order: 40,
  },
  "attendance.config.manage": {
    displayNameEs: "Configurar Asistencia", descriptionEs: "Permite administrar sitios, grupos, categorías, turnos, cuotas y kioskos.", groupKey: "attendance", order: 50,
  },

  "lms.access": {
    displayNameEs: "Acceder a Aprendizaje", descriptionEs: "Permite ver el catálogo, inscribirse, tomar los cursos asignados y registrar avance.", groupKey: "lms", order: 10,
  },
  "lms.course.manage": {
    displayNameEs: "Administrar cursos", descriptionEs: "Permite crear, editar, publicar y archivar cursos, secciones y lecciones, y administrar las plantillas de certificado.", groupKey: "lms", order: 20,
  },
  "lms.enrollment.manage": {
    displayNameEs: "Asignar cursos y ver avance", descriptionEs: "Permite asignar cursos a usuarios con fecha límite, dar de baja, ver el avance de cada alumno y emitir o revocar certificados.", groupKey: "lms", order: 30,
  },
  "lms.grade": {
    displayNameEs: "Calificar actividades y tareas", descriptionEs: "Permite revisar y calificar exámenes con respuestas abiertas y entregas de tareas, y otorgar intentos extra.", groupKey: "lms", order: 40,
  },
  "lms.assessment.results": {
    displayNameEs: "Ver resultados de evaluaciones", descriptionEs: "Permite consultar resultados, expedientes y archivos de las evaluaciones y exportarlos, sin calificar. Si una evaluación tiene evaluadores asignados, solo los de la lista.", groupKey: "lms", order: 50,
  },
  "lms.assessment.decide": {
    displayNameEs: "Registrar decisiones de evaluación", descriptionEs: "Permite registrar la decisión sobre un participante (avanza, en espera, no avanza), separada de su calificación.", groupKey: "lms", order: 60,
  },
  "bookings.access": {
    displayNameEs: "Acceder a Reservaciones", descriptionEs: "Permite entrar a los sistemas de reservaciones donde la persona es administradora, agente o lectora.", groupKey: "bookings", order: 10,
  },
  "bookings.reserve": {
    displayNameEs: "Reservar salas y recursos", descriptionEs: "Permite reservar salas y recursos de la empresa para uno mismo.", groupKey: "bookings", order: 15,
  },
  "bookings.spaces.manage": {
    displayNameEs: "Crear sistemas y recursos de reservaciones", descriptionEs: "Permite crear sistemas de reservaciones y administrar los recursos de la empresa (personal, salas, equipos, mesas) y sus horarios.", groupKey: "bookings", order: 20,
  },
  "bookings.admin": {
    displayNameEs: "Administrar todas las reservaciones", descriptionEs: "Da acceso de administrador a todos los sistemas de reservaciones de la empresa, sin ser miembro de cada uno.", groupKey: "bookings", order: 30,
  },
  "ticketing.access": {
    displayNameEs: "Acceder a Boletos", descriptionEs: "Permite entrar a los eventos donde la persona es administradora, agente o lectora.", groupKey: "ticketing", order: 10,
  },
  "ticketing.events.manage": {
    displayNameEs: "Crear eventos", descriptionEs: "Permite crear eventos con funciones, tipos de boleto y cupos; quien lo crea lo administra.", groupKey: "ticketing", order: 20,
  },
  "ticketing.checkin": {
    displayNameEs: "Controlar el acceso a eventos", descriptionEs: "Permite escanear y validar boletos en la entrada de los eventos.", groupKey: "ticketing", order: 30,
  },
  "ticketing.admin": {
    displayNameEs: "Administrar todos los eventos", descriptionEs: "Da acceso de administrador a todos los eventos de la empresa, sin ser miembro de cada uno.", groupKey: "ticketing", order: 40,
  },

  "projects.access": {
    displayNameEs: "Acceder a Proyectos",
    descriptionEs: "Permite ver el módulo de proyectos en la navegación.",
    groupKey: "projects",
    order: 10,
  },
  "projects.project.read": {
    displayNameEs: "Ver proyectos",
    descriptionEs: "Permite leer proyectos donde el usuario es miembro.",
    groupKey: "projects",
    order: 20,
  },
  "projects.project.create": {
    displayNameEs: "Crear proyectos",
    descriptionEs: "Permite crear nuevos proyectos.",
    groupKey: "projects",
    order: 30,
  },
  "projects.project.update": {
    displayNameEs: "Editar proyectos",
    descriptionEs: "Permite editar datos y columnas del proyecto.",
    groupKey: "projects",
    order: 40,
  },
  "projects.project.delete": {
    displayNameEs: "Archivar proyectos",
    descriptionEs: "Permite archivar o eliminar proyectos.",
    groupKey: "projects",
    order: 50,
  },
  "projects.connections.manage": {
    displayNameEs: "Gestionar conexiones de proyectos",
    descriptionEs: "Permite activar los módulos conectados a los proyectos y elegir qué campos muestran, editan y buscan.",
    groupKey: "projects",
    order: 51,
  },
  "projects.task.read": {
    displayNameEs: "Ver tareas",
    descriptionEs: "Permite leer tareas dentro de un proyecto.",
    groupKey: "projects",
    order: 60,
  },
  "projects.task.create": {
    displayNameEs: "Crear tareas",
    descriptionEs: "Permite crear nuevas tareas en un proyecto.",
    groupKey: "projects",
    order: 70,
  },
  "projects.task.update": {
    displayNameEs: "Editar tareas",
    descriptionEs: "Permite editar tareas existentes.",
    groupKey: "projects",
    order: 80,
  },
  "projects.task.delete": {
    displayNameEs: "Eliminar tareas",
    descriptionEs: "Permite eliminar tareas y sus subtareas.",
    groupKey: "projects",
    order: 90,
  },
  "projects.member.manage": {
    displayNameEs: "Gestionar miembros",
    descriptionEs: "Permite agregar o remover miembros del proyecto.",
    groupKey: "projects",
    order: 100,
  },
  // -----------------------------------------------------------------------
  // runly.chat
  // -----------------------------------------------------------------------
  "chat.access": {
    displayNameEs: "Acceder a Chat",
    descriptionEs: "Permite acceder al módulo de chat.",
    groupKey: "chat",
    order: 10,
  },
  "chat.conversations.read": {
    displayNameEs: "Ver conversaciones",
    descriptionEs: "Permite ver conversaciones y mensajes.",
    groupKey: "chat",
    order: 20,
  },
  "chat.conversations.create": {
    displayNameEs: "Enviar mensajes",
    descriptionEs: "Permite crear conversaciones y enviar mensajes.",
    groupKey: "chat",
    order: 30,
  },
  "chat.support.manage": {
    displayNameEs: "Gestionar soporte externo",
    descriptionEs: "Permite ver y responder conversaciones de visitantes externos.",
    groupKey: "chat",
    order: 40,
  },
  "chat.mirai.use": {
    displayNameEs: "Usar MirAI (IA del chat)",
    descriptionEs: "Permite conversar con el asistente de IA MirAI dentro del chat.",
    groupKey: "chat",
    order: 50,
  },
  "chat.calls.record": {
    displayNameEs: "Grabar llamadas",
    descriptionEs: "Permite iniciar y detener la grabación de una videollamada.",
    groupKey: "chat",
    order: 60,
  },
  "chat.calls.transcript.request": {
    displayNameEs: "Solicitar transcripción de llamadas",
    descriptionEs: "Permite solicitar y reintentar la transcripción de una llamada grabada.",
    groupKey: "chat",
    order: 61,
  },
  "chat.calls.transcript.manage": {
    displayNameEs: "Administrar transcripciones de llamadas",
    descriptionEs: "Permite eliminar cualquier transcripción y leer transcripciones de llamadas en las que no participó, dentro de una conversación que administra.",
    groupKey: "chat",
    order: 62,
  },
  "chat.calls.transcript.analyze": {
    displayNameEs: "Analizar transcripciones con MirAI",
    descriptionEs: "Permite pedirle a MirAI un resumen/minuta de una transcripción y confirmar tareas o eventos propuestos a partir de ella.",
    groupKey: "chat",
    order: 63,
  },
  // -----------------------------------------------------------------------
  // runly.inventory
  // -----------------------------------------------------------------------
  "inventory.access": {
    displayNameEs: "Acceder a Inventario",
    descriptionEs: "Permite entrar al módulo de inventario.",
    groupKey: "inventory",
    order: 10,
  },
  "inventory.item.read": {
    displayNameEs: "Ver items de inventario",
    descriptionEs: "Permite consultar el listado y detalle de activos.",
    groupKey: "inventory",
    order: 20,
  },
  "inventory.item.create": {
    displayNameEs: "Crear items de inventario",
    descriptionEs: "Permite registrar nuevos activos.",
    groupKey: "inventory",
    order: 21,
  },
  "inventory.item.update": {
    displayNameEs: "Editar items de inventario",
    descriptionEs: "Permite actualizar activos, sus archivos y comentarios.",
    groupKey: "inventory",
    order: 22,
  },
  "inventory.item.delete": {
    displayNameEs: "Eliminar items de inventario",
    descriptionEs: "Permite desactivar activos.",
    groupKey: "inventory",
    order: 23,
  },
  "inventory.item.register": {
    displayNameEs: "Confirmar altas de activos",
    descriptionEs: "Permite confirmar el alta de activos registrados como pendientes de alta.",
    groupKey: "inventory",
    order: 24,
  },
  "inventory.item.deregister": {
    displayNameEs: "Autorizar bajas de activos",
    descriptionEs: "Permite autorizar, rechazar y revertir bajas de activos.",
    groupKey: "inventory",
    order: 25,
  },
  "inventory.assignment.read": {
    displayNameEs: "Ver asignaciones de inventario",
    descriptionEs: "Permite consultar asignaciones y devoluciones de activos.",
    groupKey: "inventory",
    order: 30,
  },
  "inventory.assignment.manage": {
    displayNameEs: "Gestionar asignaciones de inventario",
    descriptionEs: "Permite asignar y devolver activos de colaboradores.",
    groupKey: "inventory",
    order: 31,
  },
  "inventory.catalog.read": {
    displayNameEs: "Ver catálogos de inventario",
    descriptionEs: "Permite consultar categorías, marcas y ubicaciones.",
    groupKey: "inventory",
    order: 40,
  },
  "inventory.catalog.manage": {
    displayNameEs: "Gestionar catálogos de inventario",
    descriptionEs: "Permite crear y editar categorías, marcas y ubicaciones.",
    groupKey: "inventory",
    order: 41,
  },
  "inventory.customfield.manage": {
    displayNameEs: "Gestionar campos personalizados de inventario",
    descriptionEs: "Permite definir campos personalizados para los activos.",
    groupKey: "inventory",
    order: 50,
  },
  "inventory.connections.manage": {
    displayNameEs: "Gestionar conexiones de inventario",
    descriptionEs: "Permite activar los módulos conectados a los artículos y elegir qué campos muestran, editan y buscan.",
    groupKey: "inventory",
    order: 51,
  },
  "inventory.custody.read": {
    displayNameEs: "Ver resguardos de inventario",
    descriptionEs: "Permite consultar los resguardos (entregas y devoluciones firmadas) y descargar sus documentos.",
    groupKey: "inventory",
    order: 32,
  },
  "inventory.custody.manage": {
    displayNameEs: "Gestionar resguardos de inventario",
    descriptionEs: "Permite crear, firmar, enviar enlaces de firma, completar y cancelar resguardos.",
    groupKey: "inventory",
    order: 33,
  },
  "inventory.custody.deliver_on_behalf": {
    displayNameEs: "Generar resguardos a nombre de otra persona",
    descriptionEs: "Permite elegir a otro usuario como quien entrega y aplicar su firma guardada cuando esa persona lo autoriza.",
    groupKey: "inventory",
    order: 33,
  },
  "inventory.custody.complete_unsigned": {
    displayNameEs: "Completar resguardos sin firma",
    descriptionEs: "Permite completar un resguardo sin la firma del colaborador (por ejemplo un préstamo temporal) indicando el motivo, que queda en la bitácora.",
    groupKey: "inventory",
    order: 33,
  },
  "inventory.template.manage": {
    displayNameEs: "Gestionar plantillas de documentos de inventario",
    descriptionEs: "Permite subir y administrar las plantillas Word o Excel de los resguardos.",
    groupKey: "inventory",
    order: 34,
  },
  "inventory.label.read": {
    displayNameEs: "Ver etiquetas de inventario",
    descriptionEs: "Permite ver las plantillas e impresoras de etiquetas, el historial de impresión y el estado de etiquetado de los equipos.",
    groupKey: "inventory",
    order: 35,
  },
  "inventory.label.print": {
    displayNameEs: "Imprimir etiquetas de inventario",
    descriptionEs: "Permite generar e imprimir etiquetas con código QR de los equipos.",
    groupKey: "inventory",
    order: 36,
  },
  "inventory.label.manage": {
    displayNameEs: "Gestionar etiquetas de inventario",
    descriptionEs: "Permite crear y editar las plantillas e impresoras de etiquetas.",
    groupKey: "inventory",
    order: 37,
  },
  "inventory.scope.all": {
    displayNameEs: "Ver todos los inventarios",
    descriptionEs: "Permite ver los items de todas las áreas, sin importar a que carpetas pertenezca. Sin este permiso solo se ven las áreas donde se es miembro.",
    groupKey: "inventory",
    order: 38,
  },
  "inventory.area.manage": {
    displayNameEs: "Gestionar áreas de inventario",
    descriptionEs: "Permite crear, renombrar, mover y desactivar áreas, y administrar sus miembros.",
    groupKey: "inventory",
    order: 39,
  },
  // -----------------------------------------------------------------------
  // runly.purchases
  // -----------------------------------------------------------------------
  "purchases.access": {
    displayNameEs: "Acceder a Compras",
    descriptionEs: "Permite entrar al módulo de compras.",
    groupKey: "purchases",
    order: 10,
  },
  "purchases.read": {
    displayNameEs: "Ver resumen de compras",
    descriptionEs: "Permite consultar indicadores y actividad reciente.",
    groupKey: "purchases",
    order: 20,
  },
  "purchases.order.read": {
    displayNameEs: "Ver órdenes de compra",
    descriptionEs: "Permite consultar órdenes de compra de la empresa.",
    groupKey: "purchases",
    order: 30,
  },
  "purchases.order.create": {
    displayNameEs: "Crear órdenes de compra",
    descriptionEs: "Permite registrar órdenes de compra.",
    groupKey: "purchases",
    order: 31,
  },
  "purchases.order.update": {
    displayNameEs: "Editar órdenes de compra",
    descriptionEs: "Permite actualizar órdenes y sus conceptos.",
    groupKey: "purchases",
    order: 32,
  },
  "purchases.invoice.read": {
    displayNameEs: "Ver facturas de proveedor",
    descriptionEs: "Permite consultar facturas vinculadas a compras.",
    groupKey: "purchases",
    order: 40,
  },
  "purchases.invoice.create": {
    displayNameEs: "Crear facturas de proveedor",
    descriptionEs: "Permite registrar facturas de proveedor.",
    groupKey: "purchases",
    order: 41,
  },
  "purchases.invoice.update": {
    displayNameEs: "Editar facturas de proveedor",
    descriptionEs: "Permite actualizar facturas y sus conceptos.",
    groupKey: "purchases",
    order: 42,
  },
  "purchases.case.read": {
    displayNameEs: "Ver expedientes de compra",
    descriptionEs: "Permite consultar el proceso integral de una adquisición.",
    groupKey: "purchases",
    order: 45,
  },
  "purchases.case.manage": {
    displayNameEs: "Gestionar expedientes de compra",
    descriptionEs: "Permite actualizar etapas y cerrar expedientes.",
    groupKey: "purchases",
    order: 46,
  },
  "purchases.supplier.read": {
    displayNameEs: "Ver proveedores",
    descriptionEs: "Permite consultar contactos usados como proveedores.",
    groupKey: "purchases",
    order: 47,
  },
  "purchases.supplier.manage": {
    displayNameEs: "Gestionar proveedores",
    descriptionEs: "Permite editar el perfil de compras de un proveedor (clave, condiciones, notas).",
    groupKey: "purchases",
    order: 48,
  },
  "purchases.request.read": {
    displayNameEs: "Ver solicitudes de compra",
    descriptionEs: "Permite consultar solicitudes de compra de la empresa.",
    groupKey: "purchases",
    order: 21,
  },
  "purchases.request.create": {
    displayNameEs: "Crear solicitudes de compra",
    descriptionEs: "Permite registrar nuevas solicitudes de compra.",
    groupKey: "purchases",
    order: 22,
  },
  "purchases.request.update": {
    displayNameEs: "Editar solicitudes de compra",
    descriptionEs: "Permite editar, enviar, cancelar y convertir solicitudes.",
    groupKey: "purchases",
    order: 23,
  },
  "purchases.quote.read": {
    displayNameEs: "Ver cotizaciones",
    descriptionEs: "Permite consultar y comparar cotizaciones de proveedores.",
    groupKey: "purchases",
    order: 24,
  },
  "purchases.quote.manage": {
    displayNameEs: "Gestionar cotizaciones",
    descriptionEs: "Permite registrar, seleccionar y descartar cotizaciones.",
    groupKey: "purchases",
    order: 25,
  },
  "purchases.approval.decide": {
    displayNameEs: "Aprobar compras",
    descriptionEs: "Permite aprobar o rechazar solicitudes, órdenes y facturas.",
    groupKey: "purchases",
    order: 26,
  },
  "purchases.receipt.read": {
    displayNameEs: "Ver recepciones",
    descriptionEs: "Permite consultar recepciones de mercancía.",
    groupKey: "purchases",
    order: 35,
  },
  "purchases.receipt.create": {
    displayNameEs: "Registrar recepciones",
    descriptionEs: "Permite registrar recepciones totales o parciales de órdenes.",
    groupKey: "purchases",
    order: 36,
  },
  "purchases.payment.manage": {
    displayNameEs: "Registrar pagos",
    descriptionEs: "Permite registrar pagos de facturas de proveedor.",
    groupKey: "purchases",
    order: 43,
  },
  "purchases.order.correct": {
    displayNameEs: "Corregir órdenes registradas",
    descriptionEs: "Permite corregir datos administrativos de una orden ya registrada (folio, referencia del proveedor, notas, fechas) con motivo e historial.",
    groupKey: "purchases",
    order: 34,
  },
  "purchases.invoice.correct": {
    displayNameEs: "Corregir facturas registradas",
    descriptionEs: "Permite corregir datos administrativos de una factura ya registrada (folio del proveedor, notas, vencimiento) con motivo e historial.",
    groupKey: "purchases",
    order: 37,
  },
  "purchases.receipt.reverse": {
    displayNameEs: "Reversar recepciones",
    descriptionEs: "Permite reversar total o parcialmente una recepción registrada indicando el motivo; la recepción original se conserva.",
    groupKey: "purchases",
    order: 42,
  },
  "purchases.payment.reverse": {
    displayNameEs: "Reversar pagos",
    descriptionEs: "Permite reversar un pago registrado indicando el motivo; el pago original se conserva.",
    groupKey: "purchases",
    order: 44,
  },
  "purchases.relation.read": {
    displayNameEs: "Ver relaciones de compra",
    descriptionEs: "Permite consultar vínculos con inventarios y documentos.",
    groupKey: "purchases",
    order: 49,
  },
  "purchases.relation.manage": {
    displayNameEs: "Gestionar relaciones de compra",
    descriptionEs: "Permite vincular y desvincular compras con inventarios y otras entidades.",
    groupKey: "purchases",
    order: 50,
  },
  "purchases.settings.manage": {
    displayNameEs: "Configurar Compras",
    descriptionEs: "Permite elegir capacidades, etapas y políticas por empresa.",
    groupKey: "purchases",
    order: 60,
  },
  "purchases.settings.read": {
    displayNameEs: "Ver configuración de Compras",
    descriptionEs: "Permite consultar capacidades, etapas y políticas de la empresa.",
    groupKey: "purchases",
    order: 59,
  },
  // -----------------------------------------------------------------------
  // runly.automations
  // -----------------------------------------------------------------------
  "automations.access": {
    displayNameEs: "Acceder a Automatizaciones",
    descriptionEs: "Permite entrar al módulo de automatizaciones.",
    groupKey: "automations",
    order: 10,
  },
  "automations.read": {
    displayNameEs: "Ver automatizaciones",
    descriptionEs: "Permite ver las automatizaciones de la empresa, su consola y su historial de ejecuciones.",
    groupKey: "automations",
    order: 20,
  },
  "automations.manage": {
    displayNameEs: "Administrar automatizaciones",
    descriptionEs: "Permite crear, editar, activar, probar y borrar automatizaciones, gestionar sus webhooks y cancelar esperas pendientes.",
    groupKey: "automations",
    order: 30,
  },
  // -----------------------------------------------------------------------
  // runly.notes
  // -----------------------------------------------------------------------
  "notes.access": {
    displayNameEs: "Acceder a Notas",
    descriptionEs: "Permite entrar al módulo de notas.",
    groupKey: "notes",
    order: 10,
  },
  "notes.notes.read": {
    displayNameEs: "Leer notas",
    descriptionEs: "Permite leer las notas propias y las compartidas.",
    groupKey: "notes",
    order: 20,
  },
  "notes.notes.create": {
    displayNameEs: "Crear notas",
    descriptionEs: "Permite crear nuevas notas.",
    groupKey: "notes",
    order: 21,
  },
  "notes.notes.update": {
    displayNameEs: "Editar notas",
    descriptionEs: "Permite editar el contenido de las notas propias o con permiso de edición.",
    groupKey: "notes",
    order: 22,
  },
  "notes.notes.delete": {
    displayNameEs: "Eliminar notas",
    descriptionEs: "Permite mover notas a la papelera y borrarlas definitivamente.",
    groupKey: "notes",
    order: 23,
  },
  "notes.folders.read": {
    displayNameEs: "Ver carpetas de notas",
    descriptionEs: "Permite ver las carpetas de notas.",
    groupKey: "notes",
    order: 30,
  },
  "notes.folders.create": {
    displayNameEs: "Crear carpetas de notas",
    descriptionEs: "Permite crear carpetas de notas.",
    groupKey: "notes",
    order: 31,
  },
  "notes.folders.update": {
    displayNameEs: "Editar carpetas de notas",
    descriptionEs: "Permite editar carpetas de notas.",
    groupKey: "notes",
    order: 32,
  },
  "notes.folders.delete": {
    displayNameEs: "Eliminar carpetas de notas",
    descriptionEs: "Permite eliminar carpetas de notas.",
    groupKey: "notes",
    order: 33,
  },
  "notes.tags.read": {
    displayNameEs: "Ver etiquetas de notas",
    descriptionEs: "Permite ver las etiquetas de notas.",
    groupKey: "notes",
    order: 40,
  },
  "notes.tags.create": {
    displayNameEs: "Crear etiquetas de notas",
    descriptionEs: "Permite crear etiquetas de notas.",
    groupKey: "notes",
    order: 41,
  },
  "notes.tags.update": {
    displayNameEs: "Editar etiquetas de notas",
    descriptionEs: "Permite editar etiquetas de notas.",
    groupKey: "notes",
    order: 42,
  },
  "notes.tags.delete": {
    displayNameEs: "Eliminar etiquetas de notas",
    descriptionEs: "Permite eliminar etiquetas de notas.",
    groupKey: "notes",
    order: 43,
  },
  "notes.shares.read": {
    displayNameEs: "Ver notas compartidas",
    descriptionEs: "Permite ver con quien estan compartidas las notas.",
    groupKey: "notes",
    order: 50,
  },
  "notes.shares.create": {
    displayNameEs: "Compartir notas",
    descriptionEs: "Permite compartir notas con otros usuarios de la empresa.",
    groupKey: "notes",
    order: 51,
  },
  "notes.shares.update": {
    displayNameEs: "Editar acceso compartido de notas",
    descriptionEs: "Permite cambiar el permiso de una nota compartida.",
    groupKey: "notes",
    order: 52,
  },
  "notes.shares.delete": {
    displayNameEs: "Revocar acceso compartido de notas",
    descriptionEs: "Permite revocar el acceso a una nota compartida.",
    groupKey: "notes",
    order: 53,
  },
  // -----------------------------------------------------------------------
  // runly.calendar
  // -----------------------------------------------------------------------
  "calendar.access": {
    displayNameEs: "Acceder al calendario",
    descriptionEs: "Permite entrar al módulo de calendario.",
    groupKey: "calendar",
    order: 10,
  },
  "calendar.calendars.read": {
    displayNameEs: "Ver calendarios",
    descriptionEs: "Permite consultar los calendarios propios y compartidos.",
    groupKey: "calendar",
    order: 20,
  },
  "calendar.calendars.create": {
    displayNameEs: "Crear calendarios",
    descriptionEs: "Permite crear nuevos calendarios.",
    groupKey: "calendar",
    order: 21,
  },
  "calendar.calendars.update": {
    displayNameEs: "Editar calendarios",
    descriptionEs: "Permite actualizar nombre, color y ajustes de un calendario.",
    groupKey: "calendar",
    order: 22,
  },
  "calendar.calendars.delete": {
    displayNameEs: "Eliminar calendarios",
    descriptionEs: "Permite eliminar calendarios.",
    groupKey: "calendar",
    order: 23,
  },
  "calendar.events.read": {
    displayNameEs: "Ver eventos",
    descriptionEs: "Permite consultar eventos y recordatorios.",
    groupKey: "calendar",
    order: 30,
  },
  "calendar.events.create": {
    displayNameEs: "Crear eventos",
    descriptionEs: "Permite crear eventos y recordatorios.",
    groupKey: "calendar",
    order: 31,
  },
  "calendar.events.update": {
    displayNameEs: "Editar eventos",
    descriptionEs: "Permite actualizar eventos y recordatorios.",
    groupKey: "calendar",
    order: 32,
  },
  "calendar.events.delete": {
    displayNameEs: "Eliminar eventos",
    descriptionEs: "Permite eliminar eventos y recordatorios.",
    groupKey: "calendar",
    order: 33,
  },
  "calendar.share.manage": {
    displayNameEs: "Gestionar accesos compartidos del calendario",
    descriptionEs: "Permite compartir calendarios y cambiar los permisos de acceso.",
    groupKey: "calendar",
    order: 40,
  },
  // -----------------------------------------------------------------------
  // runly.catalog
  // -----------------------------------------------------------------------
  "catalog.access": {
    displayNameEs: "Acceder al catálogo",
    descriptionEs: "Permite entrar al módulo de catálogo.",
    groupKey: "catalog",
    order: 10,
  },
  "catalog.products.read": {
    displayNameEs: "Ver productos",
    descriptionEs: "Permite consultar productos, variantes y su stock.",
    groupKey: "catalog",
    order: 20,
  },
  "catalog.products.create": {
    displayNameEs: "Crear productos",
    descriptionEs: "Permite registrar productos y variantes.",
    groupKey: "catalog",
    order: 21,
  },
  "catalog.products.update": {
    displayNameEs: "Editar productos",
    descriptionEs: "Permite actualizar productos y variantes.",
    groupKey: "catalog",
    order: 22,
  },
  "catalog.products.delete": {
    displayNameEs: "Eliminar productos",
    descriptionEs: "Permite eliminar productos y variantes.",
    groupKey: "catalog",
    order: 23,
  },
  "catalog.categories.read": {
    displayNameEs: "Ver categorías del catálogo",
    descriptionEs: "Permite consultar las categorías de productos.",
    groupKey: "catalog",
    order: 30,
  },
  "catalog.categories.create": {
    displayNameEs: "Crear categorías del catálogo",
    descriptionEs: "Permite crear categorías de productos.",
    groupKey: "catalog",
    order: 31,
  },
  "catalog.categories.update": {
    displayNameEs: "Editar categorías del catálogo",
    descriptionEs: "Permite actualizar categorías de productos.",
    groupKey: "catalog",
    order: 32,
  },
  "catalog.categories.delete": {
    displayNameEs: "Eliminar categorías del catálogo",
    descriptionEs: "Permite eliminar categorías de productos.",
    groupKey: "catalog",
    order: 33,
  },
  "catalog.inventory.adjust": {
    displayNameEs: "Ajustar stock del catálogo",
    descriptionEs: "Permite registrar movimientos de stock (entradas, salidas, ajustes).",
    groupKey: "catalog",
    order: 40,
  },
};

function inferGroupKey(permissionKey) {
  return String(permissionKey ?? "").split(".")[0] || "core";
}

function toLabel(value) {
  return String(value ?? "")
    .split(/[._-]/g)
    .filter(Boolean)
    .map((chunk) => chunk.charAt(0).toUpperCase() + chunk.slice(1))
    .join(" ");
}

function inferGranularPresentation(permissionKey) {
  const segments = String(permissionKey ?? "")
    .split(".")
    .filter(Boolean);
  if (segments.length < 2) return null;

  const action = segments[segments.length - 1];
  const moduleKey = segments[0];
  const featureKey =
    segments.length >= 3 ? segments.slice(1, -1).join(".") : "general";

  const actionLabel = ACTION_LABELS[action] ?? `Ejecutar ${toLabel(action)}`;
  const featureLabel = FEATURE_LABELS[featureKey] ?? toLabel(featureKey);
  const moduleLabel = MODULE_LABELS[moduleKey] ?? toLabel(moduleKey);

  return {
    name: `${actionLabel} ${featureLabel}`.trim(),
    description: `Permite ${actionLabel.toLowerCase()} acciones de ${featureLabel} en ${moduleLabel}.`,
  };
}

export function getPermissionPresentation(permissionKey) {
  const item = PERMISSION_CATALOG[permissionKey];
  const groupKey = item?.groupKey ?? inferGroupKey(permissionKey);
  const groupLabel = GROUPS[groupKey] ?? "General";
  const inferred = item ? null : inferGranularPresentation(permissionKey);
  return {
    key: permissionKey,
    name: item?.displayNameEs ?? inferred?.name ?? permissionKey,
    description:
      item?.descriptionEs ?? inferred?.description ?? "Permiso del sistema.",
    groupKey,
    groupLabel,
    sortOrder: item?.order ?? 999,
  };
}

export function groupPermissionsForUi(permissions = []) {
  const normalized = permissions.map((permission) => {
    const presentation = getPermissionPresentation(permission.key);
    return {
      ...permission,
      name: presentation.name,
      description: presentation.description,
      groupKey: presentation.groupKey,
      groupLabel: presentation.groupLabel,
      sortOrder: presentation.sortOrder,
    };
  });

  const groups = new Map();
  for (const permission of normalized) {
    const groupKey = permission.groupKey;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        groupKey,
        groupLabel: permission.groupLabel,
        permissions: [],
      });
    }
    groups.get(groupKey).permissions.push(permission);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      permissions: group.permissions.sort(
        (a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key),
      ),
    }))
    .sort((a, b) => a.groupLabel.localeCompare(b.groupLabel));
}
