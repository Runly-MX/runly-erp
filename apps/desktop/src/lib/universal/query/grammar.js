// Analytic grammar of the Home composer (Home 2.1 Q1): turns phrases like
// "cuántos switches Cisco tenemos" or "gráfica de equipos por marca" into a
// runly.query/v1 plan, and "solo Cisco" / "ahora por tipo" into a change of
// the current plan. Deterministic (vocabulary + phrase rules + the shared
// fuzzy matcher), no model. Words it cannot map stay as `terms`: the server
// resolves them against the company's real catalogs or asks.
// Pure: unit-tested with node --test.
import { tokenize, tokenQuality } from "../textMatch.js";

export const QUERY_MODULE = "runly.inventory";

export const DIMENSIONS = {
  brand: "Marca",
  category: "Tipo",
  model: "Modelo",
  location: "Ubicación",
  area: "Área",
  status: "Estado",
  adminStatus: "Estado administrativo",
  createdMonth: "Mes de alta",
};

// Phrase rules, longest first at each position. A slot is a word or a list of alternatives.
const RULES = [
  // closed filters
  { w: ["sin", ["numero", "num", "no", "n"], "de", "serie"], f: { missingSerial: true } },
  { w: ["sin", ["numero", "num", "no"], "serie"], f: { missingSerial: true } },
  { w: ["sin", ["serie", "serial", "sn"]], f: { missingSerial: true } },
  { w: ["sin", "s", "n"], f: { missingSerial: true } },
  { w: [["propuesto", "propuesta"], ["para", "de", "a"], "baja"], f: { adminStatus: "deregistration_proposed" } },
  { w: ["para", "baja"], f: { adminStatus: "deregistration_proposed" } },
  { w: [["dado", "dada"], "de", "baja"], f: { adminStatus: "deregistered" } },
  { w: [["pendiente"], "de", "alta"], f: { adminStatus: "registration_pending" } },
  { w: [["incluir", "incluyendo", "incluye", "con"], "baja"], f: { adminStatus: "all" } },
  { w: ["baja"], f: { adminStatus: "deregistered" } },
  { w: [["disponible", "libre"]], f: { status: "available" } },
  { w: [["asignado", "asignada", "prestado", "prestada"]], f: { status: "assigned" } },
  { w: [["mantenimiento", "reparacion", "taller"]], f: { status: "maintenance" } },
  // periods
  { w: ["hoy"], p: "today" },
  { w: [["esta", "este"], "semana"], p: "week" },
  { w: [["este", "esta"], "mes"], p: "month" },
  { w: [["este", "esta"], ["ano", "anio"]], p: "year" },
  // dimensions
  { w: ["estado", "administrativo"], d: "adminStatus" },
  { w: [["marca", "fabricante"]], d: "brand" },
  { w: [["tipo", "categoria", "clase"]], d: "category" },
  { w: ["modelo"], d: "model" },
  { w: [["ubicacion", "lugar", "sitio", "sede", "localidad"]], d: "location" },
  { w: [["area", "departamento"]], d: "area" },
  { w: [["estado", "estatus", "status"]], d: "status" },
  { w: [["mes", "mensual", "evolucion", "tendencia"]], d: "createdMonth" },
  // identifiers
  { w: [["numero", "num", "no"], "de", "serie"], id: "serialNumber" },
  { w: [["numero", "num", "no"], "de", "activo"], id: "assetTag" },
  { w: [["serie", "serial"]], id: "serialNumber" },
  // operations and presentations
  { w: [["cuanto", "cuanta", "cuantos", "cuantas", "total", "contar", "cuenta", "conteo", "cantidad", "numero"]], op: "count" },
  { w: [["mostrar", "muestra", "muestrame", "muestreme", "listar", "lista", "listado", "ensename", "ver", "cuales", "detalle", "registro"]], op: "list" },
  { w: [["duplicado", "duplicada", "repetido", "repetida"]], op: "duplicates" },
  { w: [["pastel", "circular", "dona", "pie"]], chart: "pie" },
  { w: [["linea", "lineas"]], chart: "line" },
  { w: [["grafica", "grafico", "graficar", "barras", "chart", "distribucion", "visualizar"]], chart: "bar" },
  { w: ["tabla"], table: true },
  { w: [["informe", "reporte", "pdf"]], action: "report" },
  { w: [["exportar", "exporta", "exportalo", "exportalos", "descargar", "descarga"]], action: "export" },
  { w: [["excel", "xlsx"]], format: "xlsx" },
  { w: ["csv"], format: "csv" },
  { w: [["por", "agrupar", "agrupa", "agrupalos", "agrupado", "agrupados", "separar", "separa", "desglose", "desglosar", "dividir", "comparar", "compara", "comparativo"]], group: true },
  { w: [["quitar", "limpiar", "reiniciar", "borrar"], ["filtros", "filtro"]], reset: true },
  { w: [["equipo", "activo", "inventario", "articulo", "bien", "dispositivo", "item"]], entity: true },
];

const FILLER = new Set([
  "a", "al", "ahora", "actualmente", "y", "de", "del", "en", "el", "la", "las", "los", "lo", "le", "les", "que", "con", "se", "son",
  "hay", "tenemos", "tengo", "tiene", "tienen", "existen", "esta", "estan", "este", "estos", "estas", "mi", "mis", "nuestro", "nuestros",
  "nuestra", "nuestras", "empresa", "todo", "todos", "todas", "me", "nos", "un", "una", "unos", "unas", "favor", "porfa", "quiero",
  "dame", "dime", "necesito", "puedes", "podrias", "solo", "solamente", "unicamente", "filtrar", "filtra", "sus", "su", "como", "en",
  "registrado", "registrada", "creado", "creada", "nuevo", "nueva", "alta", "dado", "dados", "agregado", "agregada", "mostrar", "hacer",
  "genera", "generar", "prepara", "preparar", "crear", "crea", "of", "the", "otra", "vez", "luego", "despues", "tambien", "ademas",
]);

// Exact (after plurals) anywhere; a prefix only for the word still being typed; a small typo
// only between long words. A filler word ("esta") never stretches into a keyword ("estado").
function tokenMatches(token, word, last) {
  const q = tokenQuality(token, word);
  if (q === 1) return true;
  if (FILLER.has(token)) return false;
  if (q === 0.85) return last && token.length >= 4;
  return q === 0.7 && token.length >= 5 && word.length >= 5;
}
const slotMatches = (token, slot, last) => (Array.isArray(slot) ? slot : [slot]).some((w) => tokenMatches(token, w, last));

// -> { op, groupBy, filters, period, chart, table, action, format, group, reset, entity, idField, terms }
export function scan(text) {
  // "no." / "núm." abbreviations: the shared tokenizer keeps dots for folios, the grammar does not need them.
  const tokens = tokenize(text).map((t) => t.replace(/^[.#-]+|[.#-]+$/g, "")).filter(Boolean).slice(0, 24);
  const s = { op: null, groupBy: null, filters: {}, period: null, chart: null, table: false, action: null, format: null, group: false, reset: false, entity: false, idField: null, terms: [], hits: 0 };
  let i = 0;
  while (i < tokens.length) {
    const rule = RULES.find((r) => r.w.length <= tokens.length - i && r.w.every((slot, k) => slotMatches(tokens[i + k], slot, i + k === tokens.length - 1)));
    if (!rule) {
      if (!FILLER.has(tokens[i]) && !/^\d{1,2}$/.test(tokens[i])) s.terms.push(tokens[i]);
      i += 1;
      continue;
    }
    i += rule.w.length;
    s.hits += 1;
    if (rule.f) Object.assign(s.filters, rule.f);
    if (rule.p) s.period = rule.p;
    if (rule.d) s.groupBy = rule.d;
    if (rule.id) s.idField = rule.id;
    if (rule.op === "count" || rule.op === "duplicates") s.op = s.op === "duplicates" ? s.op : rule.op;
    if (rule.op === "list" && !s.op) s.op = "list";
    if (rule.chart) s.chart = rule.chart;
    if (rule.table) s.table = true;
    if (rule.action) s.action = rule.action;
    if (rule.format) s.format = rule.format;
    if (rule.group) s.group = true;
    if (rule.reset) s.reset = true;
    if (rule.entity) s.entity = true;
  }
  return s;
}

const basePlan = () => ({ v: 1, module: QUERY_MODULE, entity: "item", op: "count", filters: {} });

const FILTER_WORDS = {
  missingSerial: () => "sin número de serie",
  status: (v) => ({ available: "disponibles", assigned: "asignados", maintenance: "en mantenimiento" })[v],
  adminStatus: (v) => ({ deregistration_proposed: "propuestos para baja", deregistered: "dados de baja", registration_pending: "pendientes de alta", all: "incluidas las bajas" })[v],
};
const PERIOD_WORDS = { today: "registrados hoy", week: "registrados esta semana", month: "registrados este mes", year: "registrados este año" };

export function describePlan(plan) {
  const head = plan.op === "count" ? "Total de activos"
    : plan.op === "group" ? `Activos por ${DIMENSIONS[plan.groupBy]?.toLowerCase() ?? "categoría"}`
      : plan.op === "duplicates" ? (plan.field === "assetTag" ? "Números de activo repetidos" : "Números de serie repetidos")
        : "Lista de activos";
  const bits = [
    ...Object.entries(plan.filters ?? {}).map(([k, v]) => FILTER_WORDS[k]?.(v)).filter(Boolean),
    plan.period ? PERIOD_WORDS[plan.period] : null,
    plan.terms?.length ? `con «${plan.terms.join(" ")}»` : null,
  ].filter(Boolean);
  return bits.length ? `${head} ${bits.join(", ")}` : head;
}

// A new, independent query, or null. `needsDimension`: a chart was asked for without saying by what.
export function parseQuery(text) {
  const s = scan(text);
  const analytic = s.op === "count" || s.op === "duplicates" || s.chart || s.action || (s.groupBy && (s.group || s.entity))
    || (s.entity && (s.op === "list" || Object.keys(s.filters).length || s.period));
  if (!analytic || s.terms.length > 4) return null;
  const plan = basePlan();
  if (Object.keys(s.filters).length) plan.filters = { ...s.filters };
  if (s.period) plan.period = s.period;
  if (s.terms.length) plan.terms = s.terms;
  let needsDimension = false;
  if (s.op === "duplicates") {
    plan.op = "duplicates";
    plan.field = s.idField === "assetTag" ? "assetTag" : "serialNumber";
    delete plan.terms;
    delete plan.period;
    plan.filters = plan.filters.adminStatus ? { adminStatus: plan.filters.adminStatus } : {};
  } else if (s.groupBy) {
    plan.op = "group";
    plan.groupBy = s.groupBy;
  } else if (s.chart || s.group) {
    needsDimension = true;
  } else if (s.op === "count") {
    plan.op = "count";
  } else {
    plan.op = "list";
  }
  if (s.chart) plan.present = plan.groupBy === "createdMonth" && s.chart === "bar" ? "line" : s.chart;
  else if (s.table) plan.present = "table";
  return { plan, action: s.action, format: s.format ?? (s.action === "export" ? "xlsx" : null), needsDimension, title: describePlan(plan) };
}

// Composer suggestions for a phrase: the query itself plus useful variants.
export function querySuggestions(text, { limit = 4 } = {}) {
  const parsed = parseQuery(text);
  if (!parsed) return [];
  const { plan } = parsed;
  const out = [];
  const withDim = (dim, present) => ({ ...parsed, needsDimension: false, plan: { ...plan, op: "group", groupBy: dim, ...(present ? { present } : {}) }, title: describePlan({ ...plan, op: "group", groupBy: dim }) });
  if (parsed.needsDimension) {
    for (const dim of ["category", "brand", "location", "status"]) out.push(withDim(dim, plan.present ?? "bar"));
  } else {
    out.push(parsed);
    if (plan.op === "count") for (const dim of ["brand", "location", "status"]) out.push(withDim(dim));
  }
  return out.slice(0, limit);
}

// Change of the plan on screen ("solo Cisco", "ahora por tipo", "mostrar gráfica", "exportar a Excel"),
// or null when the text is not a continuation (an independent query never inherits filters).
export function continueQuery(text, prev) {
  if (!prev) return null;
  const s = scan(text);
  if (s.entity && (s.op === "count" || s.op === "list") && !s.chart && !s.table) return null;
  if (s.op === "duplicates") return null;
  const touched = s.hits > 0 || s.terms.length > 0;
  if (!touched || s.terms.length > 4) return null;
  const plan = { ...prev, filters: { ...(prev.filters ?? {}) }, page: undefined };
  delete plan.terms;
  const changes = [];
  if (s.reset) {
    plan.filters = {};
    delete plan.period;
    changes.push("sin filtros");
  }
  if (Object.keys(s.filters).length) {
    Object.assign(plan.filters, s.filters);
    changes.push(Object.entries(s.filters).map(([k, v]) => FILTER_WORDS[k]?.(v)).join(", "));
  }
  if (s.period) {
    plan.period = s.period;
    delete plan.filters.createdFrom;
    delete plan.filters.createdTo;
    changes.push(PERIOD_WORDS[s.period]);
  }
  if (s.terms.length) {
    plan.terms = s.terms;
    changes.push(`solo «${s.terms.join(" ")}»`);
  }
  let needsDimension = false;
  if (s.groupBy) {
    plan.op = "group";
    plan.groupBy = s.groupBy;
    changes.push(`por ${DIMENSIONS[s.groupBy].toLowerCase()}`);
  } else if (s.op === "count" && !s.chart) {
    plan.op = "count";
    delete plan.groupBy;
    changes.push("total");
  } else if (s.op === "list" && !s.chart && !s.table && !s.action) {
    plan.op = "list";
    delete plan.groupBy;
    changes.push("como lista");
  }
  if (s.chart) {
    if (plan.op !== "group") needsDimension = true;
    plan.present = s.chart === "bar" && plan.groupBy === "createdMonth" ? "line" : s.chart;
    changes.push(s.chart === "pie" ? "gráfica circular" : s.chart === "line" ? "gráfica de líneas" : "gráfica");
  } else if (s.table) {
    plan.present = "table";
    changes.push("como tabla");
  } else if (s.group && !s.groupBy && plan.op !== "group") {
    needsDimension = true;
  }
  if (s.action === "report") changes.push("informe PDF");
  if (s.action === "export" || s.format) changes.push(`exportar a ${s.format === "csv" ? "CSV" : "Excel"}`);
  if (!changes.length && !needsDimension) return null;
  return {
    plan,
    action: s.action ?? (s.format ? "export" : null),
    format: s.format ?? (s.action === "export" ? "xlsx" : null),
    needsDimension,
    title: changes.filter(Boolean).join(" · ") || "Elegir dimensión",
  };
}
