const MODULE_LABELS = {
  "runly.core": "Runly Core",
  "runly.identity": "Identidad",
  "runly.files": "Archivos",
  "runly.company": "Empresa",
  "runly.contacts": "Contactos",
  "runly.hr": "Recursos Humanos",
  "runly.canvas": "Canvas",
  "runly.projects": "Proyectos",
  "runly.inventory": "Inventario",
  "runly.purchases": "Compras",
  "runly.pfm": "Finanzas personales",
};

function getModuleLabel(moduleKey) {
  return MODULE_LABELS[moduleKey] ?? moduleKey ?? "Modulo desconocido";
}

// entityType of an attachment -> the record it belongs to (metadata.sourceEntityId). Only the path and a generic
// label: the record's name is never read here, and the destination screen applies the reader's permissions.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECORD_ROUTES = {
  InvItem: [(id) => `/app/m/runly.inventory/inventory/${id}`, "Abrir el equipo"],
  InvCustody: [(id) => `/app/m/runly.inventory/inventory/custodies/${id}`, "Abrir el resguardo"],
  Contact: [(id) => `/app/m/runly.contacts/contacts/${id}`, "Abrir el contacto"],
  HrEmployee: [(id) => `/app/m/runly.hr/hr/employees/${id}`, "Abrir el colaborador"],
  FleetVehicle: [(id) => `/app/m/runly.fleet/vehicles/${id}`, "Abrir el vehículo"],
  FleetDriver: [(id) => `/app/m/runly.fleet/drivers/${id}`, "Abrir el conductor"],
  CanvasBoard: [(id) => `/app/m/runly.canvas/${id}`, "Abrir el plano"],
  Project: [(id) => `/app/m/runly.projects?open=project:${id}`, "Abrir el proyecto"],
  Task: [(id) => `/app/m/runly.projects?open=task:${id}`, "Abrir la tarea"],
  purchase_order: [(id) => `/app/m/runly.purchases/purchases/orders/${id}`, "Abrir la orden de compra"],
  purchase_invoice: [(id) => `/app/m/runly.purchases/purchases/invoices/${id}`, "Abrir la factura de compra"],
  LmsCourse: [(id) => `/app/m/runly.lms/courses/${id}`, "Abrir el curso"],
};

// -> { path, label } of the record an attachment belongs to, or null (a plain Files document, or no known record).
export function fileRecordLink(file) {
  const route = RECORD_ROUTES[file?.entityType];
  const id = file?.metadata?.sourceEntityId;
  return route && UUID.test(String(id ?? "")) ? { path: route[0](id), label: route[1] } : null;
}

// Every record the file really belongs to: the server's authorized owners (inventory attachment join, explicit links)
// plus the legacy metadata link, deduplicated by path. Several owners are all listed; none is chosen for the reader.
export function fileOwnerLinks(file) {
  const out = [];
  const add = (path, label) => { if (path && !out.some((o) => o.path === path)) out.push({ path, label }); };
  for (const o of file?.owners ?? []) add(o.path, o.moduleKey === "runly.inventory" ? "Abrir el equipo" : `Abrir ${o.title ?? "el registro"}`);
  const legacy = fileRecordLink(file);
  if (legacy) add(legacy.path, legacy.label);
  return out;
}

export function resolveFileOrigin(file) {
  const detailPath = `/app/m/runly.files/files/${file?.id ?? ""}`;
  const moduleKey = file?.moduleKey ?? "runly.files";
  const sourceEntityId = file?.metadata?.sourceEntityId ?? null;
  const record = fileRecordLink(file);
  if (record) {
    return { label: getModuleLabel(moduleKey), moduleLabel: getModuleLabel(moduleKey), detailPath, originPath: record.path, originLabel: record.label, originHint: "Adjunto de un registro" };
  }

  if (moduleKey === "runly.company") {
    return {
      label: "Logo de empresa",
      moduleLabel: getModuleLabel(moduleKey),
      detailPath,
      originPath: "/app/m/runly.company/company/branding",
      originHint: "Logotipo y colores de marca",
    };
  }

  if (moduleKey === "runly.contacts") {
    return {
      label: "Modulo de contactos",
      moduleLabel: getModuleLabel(moduleKey),
      detailPath,
      originPath: "/app/m/runly.contacts/contacts",
      originHint: sourceEntityId
        ? `Relacionado con contacto ${sourceEntityId}`
        : "Relacionado con contactos",
    };
  }

  if (moduleKey === "runly.files") {
    return {
      label: "Modulo de archivos",
      moduleLabel: getModuleLabel(moduleKey),
      detailPath,
      originPath: "/app/m/runly.files/files",
      originHint: "Archivo cargado desde el explorador",
    };
  }

  if (moduleKey === "runly.hr") {
    return {
      label: "Modulo de RH",
      moduleLabel: getModuleLabel(moduleKey),
      detailPath,
      originPath: sourceEntityId
        ? `/app/m/runly.hr/hr/employees/${sourceEntityId}`
        : "/app/m/runly.hr/hr/employees",
      originHint: sourceEntityId
        ? `Relacionado con colaborador ${sourceEntityId}`
        : "Relacionado con colaboradores",
    };
  }

  if (moduleKey === "runly.canvas") {
    const board = file?.entityType === "CanvasBoard" && sourceEntityId;
    return {
      label: board ? "Plano de Canvas" : "Punto de interés de Canvas",
      moduleLabel: getModuleLabel(moduleKey),
      detailPath,
      originPath: board ? `/app/m/runly.canvas/${sourceEntityId}` : "/app/m/runly.canvas",
      originHint: "Visible para los miembros del plano",
    };
  }

  return {
    label: getModuleLabel(moduleKey),
    moduleLabel: getModuleLabel(moduleKey),
    detailPath,
    originPath: null,
    originHint: "Origen no navegable en esta version",
  };
}
