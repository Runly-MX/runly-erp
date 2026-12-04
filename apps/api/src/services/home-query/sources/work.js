// Personal work as Home query sources: tasks of the projects the person owns or
// belongs to (projectsSvc.listProjects, the Projects rule), events of the
// calendars they can open (calendar event service, recurring instances included)
// and documents of Archivos they may read (files visibility.listWhere). Each
// source only ever sees what its own module would show to that person.
import { formatLocalDateTime, toLocalIso, zonedLocalToDate } from '@runly/core';
import { createProjectsService } from '../../../routes/projects/projects-service.js';
import { createCalendarEventService } from '../../../routes/calendar/calendar-event-service.js';
import { FILES_ORIGIN_MODULES, createFileVisibility, folderVisibleWhere } from '../../files/visibility.js';

const PRIORITY = { URGENT: 'Urgente', HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja', NONE: 'Sin prioridad' };
const FILE_KINDS = {
  pdf: { label: 'PDF', where: { mimeType: 'application/pdf' } },
  image: { label: 'Imágenes', where: { mimeType: { startsWith: 'image/' } } },
  sheet: { label: 'Hojas de cálculo', where: { OR: [{ mimeType: { contains: 'spreadsheet' } }, { mimeType: { contains: 'excel' } }, { mimeType: 'text/csv' }] } },
  document: { label: 'Documentos de texto', where: { OR: [{ mimeType: { contains: 'wordprocessing' } }, { mimeType: 'application/msword' }, { mimeType: { startsWith: 'text/' }, NOT: { mimeType: 'text/csv' } }] } },
  video: { label: 'Video', where: { mimeType: { startsWith: 'video/' } } },
  audio: { label: 'Audio', where: { mimeType: { startsWith: 'audio/' } } },
};
const kindOfMime = (m = '') => (m === 'application/pdf' ? 'pdf' : m.startsWith('image/') ? 'image' : m.startsWith('video/') ? 'video' : m.startsWith('audio/') ? 'audio'
  : /spreadsheet|excel/.test(m) || m === 'text/csv' ? 'sheet' : /wordprocessing|msword/.test(m) || m.startsWith('text/') ? 'document' : 'other');
const todayStart = () => zonedLocalToDate(toLocalIso());
const memo = (ctx, key, fn) => { if (!ctx.memo.has(key)) ctx.memo.set(key, fn()); return ctx.memo.get(key); };
const local = (d) => (d ? formatLocalDateTime(d).slice(0, 16).replace('T', ' ') : null);

export function createWorkSources({ prisma, eventService = createCalendarEventService({ prisma }) }) {
  const projectsSvc = createProjectsService({ prisma });
  const visibility = createFileVisibility({ prisma });
  const fileContext = (ctx) => ({ admin: ctx.isAdmin, profileId: ctx.actorProfileId, companyId: ctx.companyId, permissions: ctx.permissionSet });
  const projectIds = (ctx) => memo(ctx, 'projects', async () => (await projectsSvc.listProjects(ctx.companyId, ctx.actorProfileId)).map((p) => p.id));

  const tasks = {
    module: 'runly.projects', entity: 'task', tool: 'projects_list_tasks', permission: 'projects.task.read',
    label: 'Proyectos', icon: 'SquareCheck', noun: ['tarea', 'tareas'], countLabel: 'Total de tareas',
    path: '/app/m/runly.projects', record: '/app/m/runly.projects?open=task:{id}', note: 'tareas de tus proyectos', priority: 6,
    ops: ['count', 'list', 'group'],
    words: ['tarea|tareas|pendiente|pendientes|actividad|actividades|todo', 'to do'],
    model: 'task',
    base: async (ctx) => ({ projectId: { in: await projectIds(ctx) }, parentTaskId: null }),
    filters: {
      mine: { label: 'Asignadas a mí', flag: true, where: (_, ctx) => ({ assigneeId: ctx.actorProfileId }) },
      open: { label: 'Sin terminar', flag: true, where: () => ({ status: { isDone: false } }) },
      done: { label: 'Terminadas', flag: true, where: () => ({ status: { isDone: true } }) },
      overdue: { label: 'Vencidas', flag: true, where: () => ({ dueDate: { lt: todayStart() }, status: { isDone: false } }) },
      priority: { label: 'Prioridad', field: 'priority', values: PRIORITY },
      projectId: { label: 'Proyecto', field: 'projectId', catalog: 'project' },
      assigneeId: { label: 'Responsable', field: 'assigneeId', catalog: 'assignee' },
    },
    rules: [
      { w: 'mi|mis|mias|mios', f: { mine: true } },
      { w: 'asignada|asignadas a mi', f: { mine: true } },
      { w: 'vencida|vencidas|atrasada|atrasadas|retrasada|retrasadas', f: { overdue: true } },
      { w: 'terminada|terminadas|completada|completadas|hecha|hechas|cerrada|cerradas', f: { done: true } },
      { w: 'abierta|abiertas', f: { open: true } },
      { w: 'sin terminar', f: { open: true } },
      { w: 'en curso', f: { open: true } },
      { w: 'urgente|urgentes', f: { priority: 'URGENT' } },
      { w: 'prioridad alta', f: { priority: 'HIGH' } },
      { w: 'responsable|responsables|asignado|asignados|persona|personas|usuario|usuarios', d: 'assignee' },
      { w: 'estado|estatus|columna', d: 'status' },
      { w: 'proyecto|proyectos', d: 'project' },
      { w: 'prioridad|prioridades', d: 'priority' },
      { w: 'mes|mensual', d: 'month' },
    ],
    filterWords: { mine: { true: 'asignadas a mí' }, overdue: { true: 'vencidas' }, done: { true: 'terminadas' }, open: { true: 'sin terminar' }, priority: PRIORITY },
    dimensions: {
      status: { label: 'Estado', field: 'statusId', catalog: { model: 'taskStatus', where: async (ctx) => ({ projectId: { in: await projectIds(ctx) } }) }, empty: 'Sin estado', merge: true },
      assignee: { label: 'Responsable', field: 'assigneeId', catalog: { model: 'userProfile', label: 'displayName', where: (ctx) => ({ isBot: false, memberships: { some: { companyId: ctx.companyId, enabled: true } } }) }, empty: 'Sin asignar', filter: 'assigneeId' },
      project: { label: 'Proyecto', field: 'projectId', catalog: { model: 'project', where: async (ctx) => ({ id: { in: await projectIds(ctx) } }) }, empty: 'Sin proyecto', filter: 'projectId' },
      priority: { label: 'Prioridad', field: 'priority', labels: PRIORITY, empty: 'Sin prioridad', filter: 'priority' },
      month: { label: 'Mes de vencimiento', series: true },
    },
    quick: ['status', 'assignee', 'project'],
    period: { field: 'dueDate', label: 'Vencimiento', future: true },
    periodLabel: 'que vencen',
    list: {
      select: { id: true, title: true, dueDate: true, priority: true, project: { select: { name: true } }, status: { select: { name: true } }, assignee: { select: { displayName: true } } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      columns: [
        { key: 'title', label: 'Tarea', link: true, value: (r) => r.title },
        { key: 'project', label: 'Proyecto', value: (r) => r.project?.name },
        { key: 'status', label: 'Estado', value: (r) => r.status?.name },
        { key: 'assignee', label: 'Responsable', value: (r) => r.assignee?.displayName },
        { key: 'due', label: 'Vence', value: (r) => (r.dueDate ? toLocalIso(r.dueDate) : null) },
        { key: 'priority', label: 'Prioridad', value: (r) => PRIORITY[r.priority] ?? r.priority },
      ],
    },
  };

  // Calendar instances come from the event service (recurrences expanded, only calendars the person can open).
  const events = {
    module: 'runly.calendar', entity: 'event', tool: 'calendar_list_events', permission: 'calendar.events.read',
    label: 'Calendario', icon: 'Calendar', noun: ['evento', 'eventos'], countLabel: 'Total de eventos',
    path: '/app/m/runly.calendar/calendar', record: '/app/m/runly.calendar/calendar?open=event:{id}', note: 'eventos de los calendarios que puedes ver', priority: 7,
    ops: ['count', 'list', 'group'], memory: true,
    words: ['evento|eventos|reunion|reuniones|junta|juntas|cita|citas|agenda|calendario'],
    async load(ctx, { from, to }) {
      const next = new Date(Date.UTC(...to.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) + 86_400_000).toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax -- calendar-day arithmetic
      const rows = await eventService.listEvents({ userId: ctx.actorProfileId, companyId: ctx.companyId, start: zonedLocalToDate(from), end: zonedLocalToDate(next) });
      return (rows ?? []).map((e) => {
        const startAt = new Date(e.startAt);
        const endAt = e.endAt ? new Date(e.endAt) : null;
        return { id: String(e.id).split('_')[0], title: e.title, startAt, endAt, allDay: Boolean(e.allDay), calendar: e.calendar?.name ?? null, guests: (e.attendees ?? []).length };
      }).sort((a, b) => a.startAt - b.startAt);
    },
    filters: {
      allDay: { label: 'Todo el día', flag: true, match: (r) => r.allDay },
      withGuests: { label: 'Con invitados', flag: true, match: (r) => r.guests > 0 },
    },
    rules: [
      { w: 'todo el dia', f: { allDay: true } },
      { w: 'con invitados|asistentes|participantes', f: { withGuests: true } },
      { w: 'dia|diario|dias', d: 'day' },
      { w: 'semana|semanal|semanas', d: 'week' },
      { w: 'calendario|calendarios', d: 'calendar' },
      { w: 'hora|horas|tiempo|duracion', measure: 'hours' },
    ],
    filterWords: { allDay: { true: 'de todo el día' }, withGuests: { true: 'con invitados' } },
    dimensions: {
      day: { label: 'Día', series: true, key: (r) => formatLocalDateTime(r.startAt).slice(0, 10), name: (k) => k, drill: (k) => ({ filters: { from: k, to: k }, clearPeriod: true }) },
      week: {
        label: 'Semana', series: true,
        key: (r) => { const d = formatLocalDateTime(r.startAt).slice(0, 10); const [y, m, dd] = d.split('-').map(Number); const dow = (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() + 6) % 7; return new Date(Date.UTC(y, m - 1, dd - dow)).toISOString().slice(0, 10); }, // eslint-disable-line no-restricted-syntax -- calendar-day arithmetic
        name: (k) => `Semana del ${k}`,
      },
      calendar: { label: 'Calendario', key: (r) => r.calendar ?? 'Sin calendario', name: (k) => k },
    },
    // Scheduled time only: an event's planned duration is not time actually worked.
    measures: { hours: { label: 'Horas programadas', value: (r) => (r.allDay || !r.endAt ? 0 : (r.endAt - r.startAt) / 3_600_000) } },
    quick: ['day', 'calendar'],
    period: { label: 'Fecha', default: 'next7', maxDays: 62, future: true },
    periodLabel: '',
    list: {
      columns: [
        { key: 'title', label: 'Evento', link: true, value: (r) => r.title || 'Sin título' },
        { key: 'start', label: 'Inicio', value: (r) => (r.allDay ? `${local(r.startAt).slice(0, 10)} · todo el día` : local(r.startAt)) },
        { key: 'end', label: 'Fin', value: (r) => (r.allDay ? null : local(r.endAt)) },
        { key: 'calendar', label: 'Calendario', value: (r) => r.calendar },
        { key: 'guests', label: 'Invitados', number: true, value: (r) => r.guests },
      ],
    },
  };

  const files = {
    module: 'runly.files', entity: 'file', tool: null, permission: 'files.assets.read',
    label: 'Archivos', icon: 'FileText', noun: ['archivo', 'archivos'], countLabel: 'Total de archivos',
    path: '/app/m/runly.files/files', record: '/app/m/runly.files/files/{id}', note: 'documentos de Archivos que puedes abrir', priority: 8,
    ops: ['count', 'list', 'group'],
    words: ['archivo|archivos|documento|documentos|fichero|ficheros'],
    model: 'fileAsset',
    base: async (ctx) => ({
      entityId: ctx.companyId, enabled: true, entityType: 'AtlasFile', OR: [{ moduleKey: null }, { moduleKey: { in: FILES_ORIGIN_MODULES } }],
      AND: [await visibility.listWhere(fileContext(ctx))],
    }),
    filters: {
      kind: { label: 'Tipo', values: Object.fromEntries(Object.entries(FILE_KINDS).map(([k, v]) => [k, v.label])), where: (v) => FILE_KINDS[v].where },
      mine: { label: 'Subidos por mí', flag: true, where: (_, ctx) => ({ uploadedById: ctx.actorProfileId }) },
      folderId: { label: 'Carpeta', field: 'folderId', catalog: 'folder' },
    },
    rules: [
      { w: 'pdf|pdfs', f: { kind: 'pdf' } },
      { w: 'imagen|imagenes|foto|fotos|fotografia|fotografias', f: { kind: 'image' } },
      { w: 'excel|hoja|hojas', f: { kind: 'sheet' } },
      { w: 'hoja|hojas de calculo', f: { kind: 'sheet' } },
      { w: 'word', f: { kind: 'document' } },
      { w: 'video|videos', f: { kind: 'video' } },
      { w: 'mi|mis|mios', f: { mine: true } },
      { w: 'subido|subidos por mi', f: { mine: true } },
      { w: 'tipo|formato|formatos|clase', d: 'kind' },
      { w: 'carpeta|carpetas|ubicacion', d: 'folder' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'month' },
    ],
    filterWords: { mine: { true: 'subidos por mí' }, kind: Object.fromEntries(Object.entries(FILE_KINDS).map(([k, v]) => [k, v.label.toLowerCase()])) },
    dimensions: {
      kind: { label: 'Tipo', field: 'mimeType', name: kindOfMime, labels: { ...Object.fromEntries(Object.entries(FILE_KINDS).map(([k, v]) => [k, v.label])), other: 'Otros' }, empty: 'Otros', merge: true, drillKey: (k) => (FILE_KINDS[k] ? { kind: k } : null) },
      folder: { label: 'Carpeta', field: 'folderId', catalog: { model: 'fileFolder', where: async (ctx) => ({ AND: [{ companyId: ctx.companyId }, await folderVisibleWhere(prisma, fileContext(ctx))] }) }, empty: 'Sin carpeta', filter: 'folderId' },
      month: { label: 'Mes de carga', series: true },
    },
    quick: ['kind', 'folder', 'month'],
    period: { field: 'createdAt', label: 'Carga' },
    periodLabel: 'subidos',
    list: {
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true, folder: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      columns: [
        { key: 'name', label: 'Archivo', link: true, value: (r) => r.originalName },
        { key: 'kind', label: 'Tipo', value: (r) => FILE_KINDS[kindOfMime(r.mimeType)]?.label ?? 'Otros' },
        { key: 'folder', label: 'Carpeta', value: (r) => r.folder?.name },
        { key: 'size', label: 'Tamaño (KB)', number: true, value: (r) => Math.round(r.sizeBytes / 1024) },
        { key: 'created', label: 'Subido', value: (r) => local(r.createdAt) },
      ],
    },
  };
  return [tasks, events, files];
}
