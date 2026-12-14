// Business-entity identity for discovery. Entities are NOT Prisma models: each one is evidenced by an
// existing contract (Home source, native-domain spec) or, failing that, by the operation's own name
// structure (`module.entity.verb`). Nothing is inferred from name coincidences across modules, and an
// operation we cannot place stays `pending` instead of receiving an invented entity.
//   declared    one business entity
//   multi       several explicit entities (entities[])
//   transversal acts on whatever the module's records are (selections, results, sources, files)
//   by-design   catalogs, schemas, guides: no record entity exists
//   pending     insufficient evidence
const t = (re, status, ...entities) => [new RegExp(re), status, entities];

export const ENTITY_RULES = {
  'runly.inventory': [t('^home_item$|^inventory_(resolve|deep_search|aggregate|select|selection_|source|reconcile|result_|receipt_read)|^inventory\\.(bulk_|assign|return|attach|comment)', 'declared', 'item'),
    t('^inventory_(schema|catalog)$', 'by-design'), t('^inventory_(evidence|ocr_|content_read|file_versions)', 'multi', 'item', 'file'),
    t('^inventory_procurement$|^inventory\\.relate_purchase$', 'multi', 'item', 'order')],
  'runly.purchases': [t('^home_order$', 'declared', 'order'), t('^home_invoice$', 'declared', 'invoice'), t('^purchases\\.request\\.create$', 'declared', 'request'),
    t('^purchases_schema$', 'by-design'), t('^purchases_(order_detail|pending_delivery|price_history|order_items)$', 'declared', 'order'), t('^purchases_quantity_issues$', 'multi', 'order', 'receipt'), t('^purchases_(files|history|content_|evidence_|file_versions)', 'transversal'),
    t('^purchases_(pending|search_documents|list_approvals|spend_summary|deep_search|aggregate|select|selection_|source|reconcile|result_|receipt_read|relations)|^purchases\\.(approval|documents|records)', 'multi', 'request', 'quote', 'order', 'invoice', 'receipt')],
  'runly.fleet': [t('^home_vehicle$|^fleet_(vehicles_|vehicle_)|^fleet\\.vehicle\\.', 'declared', 'vehicle'), t('^home_service$|^fleet_reports_page$', 'declared', 'service'),
    t('^fleet_drivers_search$', 'declared', 'driver'), t('^fleet\\.insurance\\.', 'declared', 'insurance_policy'), t('^fleet_schema$', 'by-design'),
    t('^fleet_(files|history|content_|evidence_|file_versions)', 'transversal'),
    t('^fleet_(summary|deep_search|aggregate|select|selection_|source|reconcile|result_|receipt_read)|^fleet\\.records\\.', 'multi', 'vehicle', 'driver', 'service', 'insurance_policy')],
  'runly.projects': [t('task', 'declared', 'task'), t('^projects_(list_projects|detail|page)$|^projects\\.project\\.', 'declared', 'project'), t('^projects\\.time\\.', 'declared', 'time_entry'), t('^projects_(workload|time_summary)$', 'multi', 'task', 'project')],
  'runly.calendar': [t('event', 'declared', 'event'), t('^calendar_calendars$', 'declared', 'calendar'), t('^calendar_summary$', 'multi', 'event', 'calendar'), t('^calendar_free_slots$', 'by-design')],
  'runly.files': [t('^home_file$|^file_details$|^files_(metadata|search|record_attachments)$|^files\\.content\\.', 'declared', 'file'), t('^folder', 'declared', 'folder'),
    t('^(intelligence_capabilities|files_attachment_targets)$', 'by-design'), t('^(source_|sources_|result_|content_|search_start|reconcile_start)', 'transversal')],
  'runly.contacts': [t('.', 'declared', 'contact')],
  'runly.documents': [t('^documents_(search|metadata)$|^documents\\.document\\.', 'declared', 'document'), t('^documents_(kinds|templates)$', 'by-design')],
  'runly.canvas': [t('^canvas_board_types$', 'by-design'), t('^canvas_boards$|^canvas_board_summary$|^canvas\\.board\\.', 'declared', 'board'), t('hotspot', 'declared', 'hotspot')],
  'runly.core': [t('^operations_contract$', 'by-design'), t('^(cross_domain_relations)$|^module_action|^operation_plan', 'multi'), t('^(module_|native_|operations_)', 'transversal')],
  'runly.chat': [t('^chat_my_conversations$', 'declared', 'conversation'), t('^chat_recordings$', 'declared', 'recording'), t('^chat_transcript', 'declared', 'transcript')],
  'runly.lms': [t('^lms\\.assessment\\.activity\\.|^lms_assessment_activity_detail$', 'declared', 'assessment_activity'), t('^lms\\.assessment\\.question\\.|^lms_assessment_questions$', 'declared', 'assessment_question'),
    t('grader', 'declared', 'assessment_grader'), t('participants', 'declared', 'assessment_participant'), t('results|review', 'declared', 'assessment_result'), t('assessment', 'declared', 'assessment'),
    t('^lms\\.section\\.|^lms\\.course\\.reorder$', 'declared', 'section'), t('course', 'declared', 'course'), t('lesson', 'declared', 'lesson'), t('question', 'declared', 'quiz_question'),
    t('enrollment', 'declared', 'enrollment'), t('certificate_template', 'declared', 'certificate_template')],
  'runly.website': [t('^website_overview$', 'multi', 'page', 'release'), t('^website_releases$|^website\\.publication\\.', 'declared', 'release'), t('^website_block_catalog$', 'by-design'),
    t('page', 'declared', 'page'), t('^website_media$', 'declared', 'media_asset'), t('^website\\.site\\.', 'declared', 'site')],
  'runly.activity': [t('.', 'declared', 'activity')],
  'runly.hr': [t('employee|headcount', 'declared', 'employee'), t('departments', 'declared', 'department'), t('positions', 'declared', 'position')],
  'runly.ledger': [t('account', 'declared', 'account'), t('transaction', 'declared', 'transaction'), t('categories', 'declared', 'category'), t('groups', 'declared', 'group'), t('^ledger_summary$', 'multi', 'transaction', 'account')],
  'runly.catalog': [t('product', 'declared', 'product'), t('categor', 'declared', 'category')],
  'runly.pfm': [t('wallet', 'declared', 'wallet'), t('movement|spending', 'declared', 'movement'), t('budget', 'declared', 'budget'), t('categories', 'declared', 'category'), t('^pfm_overview$', 'multi', 'wallet', 'movement', 'budget')],
  'runly.notes': [t('^notes_folders$', 'declared', 'note_folder'), t('^notes_tags$', 'declared', 'note_tag'), t('^notes', 'declared', 'note')],
  'runly.studio': [t('design|apply_changes', 'declared', 'design'), t('template', 'declared', 'template'), t('icon_search|media', 'declared', 'asset'), t('^studio_composition_guide$', 'by-design'), t('^studio_overview$', 'multi', 'design', 'template')],
};

// Singular/plural Spanish labels used by discovery; aliases extend search vocabulary (entity-specific, not module-wide).
export const ENTITY_LABELS = {
  item: ['equipo', 'equipos', 'activo', 'computadora', 'switch', 'serie'], order: ['orden de compra', 'ordenes de compra'], invoice: ['factura', 'facturas'], request: ['solicitud de compra', 'solicitudes de compra'],
  quote: ['cotizacion', 'cotizaciones'], receipt: ['recepcion', 'recepciones'], vehicle: ['vehiculo', 'vehiculos', 'camioneta', 'camionetas', 'unidad'], service: ['mantenimiento', 'mantenimientos', 'servicio', 'reporte'],
  driver: ['conductor', 'conductores', 'chofer'], insurance_policy: ['poliza', 'polizas', 'seguro'], task: ['tarea', 'tareas', 'pendientes'], project: ['proyecto', 'proyectos'], time_entry: ['horas', 'tiempo'],
  event: ['evento', 'eventos', 'cita', 'agenda'], calendar: ['calendario', 'calendarios'], file: ['archivo', 'archivos', 'fotografia', 'fotografias', 'foto', 'evidencia', 'evidencias', 'documentacion'],
  folder: ['carpeta', 'carpetas'], contact: ['contacto', 'contactos', 'proveedor', 'proveedores', 'cliente', 'clientes'], document: ['documento', 'documentos'], board: ['tablero', 'plano', 'planos'],
  hotspot: ['punto', 'hotspot'], conversation: ['conversacion', 'mensajes', 'chat'], recording: ['grabacion', 'grabaciones'], transcript: ['transcripcion', 'transcripciones'], course: ['curso', 'cursos'],
  lesson: ['leccion'], assessment: ['evaluacion', 'evaluaciones', 'examen'], employee: ['empleado', 'empleados', 'personal'], department: ['departamento'], position: ['puesto'],
  account: ['cuenta', 'cuentas'], transaction: ['transaccion', 'movimientos'], category: ['categoria'], product: ['producto', 'productos'], wallet: ['cartera'], movement: ['movimiento', 'gasto'],
  budget: ['presupuesto'], note: ['nota', 'notas'], design: ['diseno', 'disenos'], template: ['plantilla', 'plantillas'], page: ['pagina', 'paginas'], release: ['publicacion'], site: ['sitio'], activity: ['actividad'],
};

const SPECIFIC_EVIDENCE = new Set(['inventory:item', 'purchases:order', 'purchases:invoice', 'fleet:vehicle', 'fleet:service', 'projects:task', 'calendar:event', 'files:file']); // Home sources
// Selection/result/source tools act on a bound selection, not on records: they are transversal whatever module they live in.
export const SELECTION_OP = /(^|_)(select|selection|result|source|reconcile|receipt|release|renew|derive)(_|$)/;
export function classifyEntity(moduleKey, operation) {
  for (let [re, status, entities] of ENTITY_RULES[moduleKey] ?? []) {
    if (!re.test(operation)) continue;
    if ((status === 'declared' || status === 'multi') && SELECTION_OP.test(operation)) status = 'transversal';
    const domain = moduleKey.split('.')[1];
    const evidence = entities.some(e => SPECIFIC_EVIDENCE.has(`${domain}:${e}`)) ? 'home-source' : status === 'declared' || status === 'multi' ? 'operation-contract-name' : 'design';
    return { entityStatus: status, entityKey: status === 'declared' ? entities[0] : null, entities, entityEvidence: evidence };
  }
  return { entityStatus: 'pending', entityKey: null, entities: [], entityEvidence: 'none' };
}
