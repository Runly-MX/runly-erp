// Analytic grammar of the Home composer (Home 2.1 Q1, generalized in Q4): turns
// phrases like "cuántos switches Cisco tenemos", "vehículos en mantenimiento" or
// "mis tareas vencidas por proyecto" into runly.query/v1 plans, and "solo Cisco" /
// "ahora por tipo" into a change of the plan on screen. The words of each
// application come from its source declaration (GET /home/query/sources: only
// the sources the person may query); operations, periods, charts and actions are
// shared. Deterministic (phrase rules + the shared fuzzy matcher), no model.
// Words it cannot map stay as `terms`: the server resolves them against the
// company's real catalogs or asks. Pure: unit-tested with node --test.
import { tokenize, tokenQuality } from "../textMatch.js";

// Phrase syntax of the declarations: words separated by spaces, alternatives by "|".
const slotsOf = (phrase) => phrase.split(" ").filter(Boolean).map((s) => (s.includes("|") ? s.split("|") : s));

// Shared phrase rules. A slot is a word or a list of alternatives.
const COMMON = [
  { w: "hoy", p: "today" },
  { w: "manana", p: "tomorrow" },
  { w: "proximos|proximas siete|7 dias", p: "next7" },
  { w: "proxima|siguiente semana", p: "next7" },
  { w: "proximo|proxima|proximos|proximas", p: "next7", weak: true },
  { w: "ultimos|ultimas treinta|30 dias", p: "last30" },
  { w: "ultimo mes", p: "last30" },
  { w: "esta|este semana", p: "week" },
  { w: "este|esta mes", p: "month" },
  { w: "este|esta ano|anio", p: "year" },
  { w: "cuanto|cuanta|cuantos|cuantas|total|contar|cuenta|conteo|cantidad|numero", op: "count" },
  { w: "mostrar|muestra|muestrame|muestreme|listar|lista|listado|ensename|ver|cuales|detalle|registro", op: "list" },
  { w: "duplicado|duplicada|repetido|repetida", op: "duplicates" },
  { w: "pastel|circular|dona|pie", chart: "pie" },
  { w: "linea|lineas", chart: "line" },
  { w: "grafica|grafico|graficar|barras|chart|distribucion|visualizar", chart: "bar" },
  { w: "tabla", table: true },
  { w: "informe|reporte|pdf", action: "report" },
  { w: "exportar|exporta|exportalo|exportalos|descargar|descarga", action: "export" },
  { w: "excel|xlsx", format: "xlsx" },
  { w: "csv", format: "csv" },
  { w: "por|agrupar|agrupa|agrupalos|agrupado|agrupados|separar|separa|desglose|desglosar|dividir|comparar|compara|comparativo", group: true },
  { w: "quitar|limpiar|reiniciar|borrar filtros|filtro", reset: true },
  // Order of the groups (most first unless asked otherwise).
  { w: "menor a mayor", order: "asc" },
  { w: "mayor a menor", order: "desc" },
  // Exact: with typo tolerance "descendente" and "ascendente" read as each other.
  { w: "ascendente|creciente", order: "asc", exact: true },
  { w: "descendente|decreciente", order: "desc", exact: true },
  { w: "ordena|ordenar|ordenalos|ordenalas|ordenado|ordenados|ordenadas|orden", order: "sort" },
].map((r) => ({ ...r, w: slotsOf(r.w) }));

const FILLER = new Set([
  "a", "al", "ahora", "actualmente", "y", "de", "del", "en", "el", "la", "las", "los", "lo", "le", "les", "que", "con", "se", "son",
  "hay", "tenemos", "tengo", "tiene", "tienen", "existen", "esta", "estan", "este", "estos", "estas", "mi", "mis", "nuestro", "nuestros",
  "nuestra", "nuestras", "empresa", "todo", "todos", "todas", "me", "nos", "un", "una", "unos", "unas", "favor", "porfa", "quiero",
  "dame", "dime", "necesito", "puedes", "podrias", "solo", "solamente", "unicamente", "filtrar", "filtra", "sus", "su", "como", "para",
  "registrado", "registrada", "creado", "creada", "nuevo", "nueva", "alta", "dado", "dados", "agregado", "agregada", "mostrar", "hacer",
  "genera", "generar", "prepara", "preparar", "crear", "crea", "of", "the", "with", "and", "otra", "vez", "luego", "despues", "tambien", "ademas",
  "tengo", "hay", "quedan", "queda", "van", "voy",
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

// Declarations -> sources with compiled rules (memoized per list).
const compiled = new WeakMap();
export function compileSources(list) {
  if (!Array.isArray(list)) return [];
  if (compiled.has(list)) return compiled.get(list);
  const out = list.map((s) => {
    const own = [
      ...(s.words ?? []).map((w) => ({ w: slotsOf(w), entity: true })),
      ...(s.rules ?? []).map((r) => ({ ...r, w: slotsOf(r.w), own: true })),
    ];
    // Longest phrase first; at equal length the application's own words win over shared ones ("próximos servicios").
    const rules = [...own, ...COMMON].map((r, i) => ({ ...r, i })).sort((a, b) => b.w.length - a.w.length || Number(Boolean(b.own || b.entity)) - Number(Boolean(a.own || a.entity)) || a.i - b.i);
    return { ...s, compiled: rules };
  });
  compiled.set(list, out);
  return out;
}

const keyOf = (s) => `${s.module}:${s.entity}`;
export const sourceOfPlan = (plan, sources) => compileSources(sources).find((s) => s.module === plan?.module && s.entity === plan?.entity) ?? null;

// -> { op, groupBy, filters, period, chart, table, action, format, group, reset, entity, idField, measure, terms, own, hits }
export function scan(text, source) {
  // "no." / "núm." abbreviations: the shared tokenizer keeps dots for folios, the grammar does not need them.
  const tokens = tokenize(text).map((t) => t.replace(/^[.#-]+|[.#-]+$/g, "")).filter(Boolean).slice(0, 24);
  const s = { op: null, groupBy: null, filters: {}, period: null, chart: null, table: false, action: null, format: null, group: false, reset: false, entity: false, idField: null, measure: null, order: null, terms: [], hits: 0, own: 0, prop: false };
  const rules = source?.compiled ?? COMMON;
  let i = 0;
  // A property word ("estado", "condición", "tipo") followed by a value is only a label of that value
  // ("cámaras con status alta"): it names no grouping, and the value after it is never dropped as filler.
  let afterProp = false;
  let afterGroup = false;
  while (i < tokens.length) {
    const rule = rules.find((r) => r.w.length <= tokens.length - i && r.w.every((slot, k) => (r.exact ? [slot].flat().includes(tokens[i + k]) : slotMatches(tokens[i + k], slot, i + k === tokens.length - 1))));
    if (!rule) {
      if ((afterProp || !FILLER.has(tokens[i])) && !/^\d{1,2}$/.test(tokens[i])) s.terms.push(tokens[i]);
      afterProp = false;
      i += 1;
      continue;
    }
    i += rule.w.length;
    s.hits += 1;
    if (rule.own || rule.entity) s.own += 1;
    if (rule.prop || (rule.d && !afterGroup && !s.group && i < tokens.length && !FILLER.has(tokens[i]))) {
      afterProp = true;
      s.prop = true;
      afterGroup = false;
      continue;
    }
    afterProp = false;
    afterGroup = Boolean(rule.group);
    if (rule.f) Object.assign(s.filters, rule.f);
    if (rule.p && !(rule.weak && s.period)) s.period = rule.p;
    if (rule.d) s.groupBy = rule.d;
    if (rule.id) s.idField = rule.id;
    if (rule.measure) s.measure = rule.measure;
    if (rule.op === "count" || rule.op === "duplicates") s.op = s.op === "duplicates" ? s.op : rule.op;
    if (rule.op === "list" && !s.op) s.op = "list";
    if (rule.chart) s.chart = rule.chart;
    if (rule.table) s.table = true;
    if (rule.action) s.action = rule.action;
    if (rule.format) s.format = rule.format;
    if (rule.group) s.group = true;
    if (rule.reset) s.reset = true;
    if (rule.order && (rule.order !== "sort" || !s.order)) s.order = rule.order;
    if (rule.entity) s.entity = true;
  }
  return s;
}

const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const PERIOD_WORDS = { today: "hoy", tomorrow: "mañana", week: "esta semana", next7: "en los próximos 7 días", month: "este mes", last30: "en los últimos 30 días", year: "este año" };
const dimLabel = (source, key) => source?.dimensions?.find((d) => d.key === key)?.label ?? "categoría";

export function describePlan(plan, source) {
  const many = source?.noun?.[1] ?? "registros";
  const measure = plan.measure ? source?.measures?.find((m) => m.key === plan.measure)?.label : null;
  const head = plan.op === "count" ? (measure ? `${measure} de ${many}` : source?.countLabel ?? "Total")
    : plan.op === "group" ? `${measure ? `${measure} de ${many}` : capital(many)} por ${dimLabel(source, plan.groupBy).toLowerCase()}`
      : plan.op === "duplicates" ? (plan.field === "assetTag" ? "Números de activo repetidos" : "Números de serie repetidos")
        : `Lista de ${many}`;
  const words = source?.filterWords ?? {};
  const bits = [
    ...Object.entries(plan.filters ?? {}).map(([k, v]) => {
      const w = words[k]?.[String(v)];
      return typeof w === "string" ? w.toLowerCase() : null;
    }).filter(Boolean),
    plan.period ? `${source?.periodLabel ?? ""} ${PERIOD_WORDS[plan.period]}`.trim() : null,
    plan.terms?.length ? `con «${plan.terms.join(" ")}»` : null,
  ].filter(Boolean);
  return bits.length ? `${head} ${bits.join(", ")}` : head;
}

const analyticOf = (s) => s.op === "count" || s.op === "duplicates" || s.chart || s.action || (s.groupBy && (s.group || s.entity))
  || (s.entity && (s.op === "list" || Object.keys(s.filters).length || s.period || s.measure))
  // "cámaras con status alta": no entity word, but a filter of the application plus a catalog word is a list.
  || ((Object.keys(s.filters).length > 0 || s.prop) && s.terms.length > 0);

// One source's reading of the text -> a query or null. `needsDimension`: a chart was asked for without saying by what.
function planFor(source, s) {
  const plan = { v: 1, module: source.module, entity: source.entity, op: "count", filters: {} };
  if (Object.keys(s.filters).length) plan.filters = { ...s.filters };
  if (s.period && source.period) plan.period = s.period;
  if (s.terms.length) plan.terms = s.terms;
  if (s.measure) plan.measure = s.measure;
  let needsDimension = false;
  if (s.op === "duplicates" && source.ops.includes("duplicates")) {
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
  } else if (s.op === "count" || (s.measure && s.op !== "list")) {
    plan.op = "count";
  } else {
    plan.op = "list";
  }
  if (s.chart) plan.present = source.dimensions.find((d) => d.key === plan.groupBy)?.series && s.chart === "bar" ? "line" : s.chart;
  else if (s.table) plan.present = "table";
  return { plan, action: s.action, format: s.format ?? (s.action === "export" ? "xlsx" : null), needsDimension, title: describePlan(plan, source), source: keyOf(source) };
}

// Independent queries for a phrase, best source first. The source is the one whose own words the phrase uses
// (entity words weigh most); with none, every source that resolves catalog words is offered, in declared order.
export function parseQueries(text, sources) {
  const list = compileSources(sources);
  if (!list.length) return [];
  const reads = list.map((source) => ({ source, s: scan(text, source) })).filter(({ s }) => analyticOf(s) && s.terms.length <= 4);
  if (!reads.length) return [];
  const score = ({ s }) => (s.entity ? 100 : 0) + s.own * 10 - s.terms.length;
  const best = Math.max(...reads.map(score));
  const top = reads.filter((r) => score(r) === best).sort((a, b) => (a.source.priority ?? 99) - (b.source.priority ?? 99));
  return top.map(({ source, s }) => planFor(source, s));
}

export const parseQuery = (text, sources) => parseQueries(text, sources)[0] ?? null;

// A question asked to MirAI that the query engine answers exactly ("cuántas laptops tenemos", "equipos por marca"):
// a total or a grouping of one source, short, nothing to explain or combine. Answered without a model (0 tokens).
const NEEDS_MODEL = new Set(["y", "porque", "explica", "explicame", "analiza", "resume", "resumen", "recomienda", "sugiere", "compara", "cuando", "quien", "donde"]);
export function directQuery(text, sources) {
  const tokens = tokenize(text);
  if (!tokens.length || tokens.length > 8 || tokens.some((t) => NEEDS_MODEL.has(t)) || /\bpor\s+qu[eé]\b/i.test(text)) return null;
  const q = parseQuery(text, sources);
  return q && !q.needsDimension && !q.action && ["count", "group"].includes(q.plan.op) && (q.plan.terms?.length ?? 0) <= 2 ? q : null;
}

// Composer suggestions for a phrase: the query itself plus useful variants (and the other applications it may mean).
export function querySuggestions(text, sources, { limit = 4 } = {}) {
  const all = parseQueries(text, sources);
  if (!all.length) return [];
  const out = [];
  const withDim = (parsed, source, dim, present) => {
    const plan = { ...parsed.plan, op: "group", groupBy: dim, ...(present ? { present } : {}) };
    return { ...parsed, needsDimension: false, plan, title: describePlan(plan, source) };
  };
  const [first, ...others] = all;
  const source = sourceOfPlan(first.plan, sources);
  if (first.needsDimension) {
    for (const dim of source.quick) out.push(withDim(first, source, dim, first.plan.present ?? "bar"));
  } else {
    out.push(first);
    for (const other of others.slice(0, 2)) out.push(other);
    if (first.plan.op === "count" && !others.length) for (const dim of source.quick) out.push(withDim(first, source, dim));
  }
  return out.slice(0, limit);
}

// Change of the plan on screen ("solo Cisco", "ahora por tipo", "mostrar gráfica", "exportar a Excel"),
// or null when the text is not a continuation (an independent query never inherits filters).
export function continueQuery(text, prev, sources) {
  if (!prev) return null;
  const source = sourceOfPlan(prev, sources);
  if (!source) return null;
  const s = scan(text, source);
  if (s.entity && (s.op === "count" || s.op === "list") && !s.chart && !s.table) return null;
  // Another application's words start a new query.
  if (!s.entity && compileSources(sources).some((o) => o !== source && scan(text, o).entity)) return null;
  if (s.op === "duplicates") return null;
  const touched = s.hits > 0 || s.terms.length > 0;
  if (!touched || s.terms.length > 4) return null;
  const plan = { ...prev, filters: { ...(prev.filters ?? {}) }, page: undefined };
  delete plan.terms;
  const changes = [];
  const words = source.filterWords ?? {};
  if (s.reset) {
    plan.filters = {};
    delete plan.period;
    changes.push("sin filtros");
  }
  if (Object.keys(s.filters).length) {
    Object.assign(plan.filters, s.filters);
    changes.push(Object.entries(s.filters).map(([k, v]) => String(words[k]?.[String(v)] ?? "").toLowerCase()).filter(Boolean).join(", ") || "filtro");
  }
  if (s.period && source.period) {
    plan.period = s.period;
    for (const k of ["createdFrom", "createdTo", "from", "to"]) delete plan.filters[k];
    changes.push(PERIOD_WORDS[s.period]);
  }
  if (s.terms.length) {
    plan.terms = s.terms;
    changes.push(`solo «${s.terms.join(" ")}»`);
  }
  if (s.order) {
    plan.order = s.order === "asc" ? "asc" : "desc";
    changes.push(plan.order === "asc" ? "de menor a mayor" : "de mayor a menor");
  }
  if (s.measure) {
    plan.measure = s.measure;
    changes.push(source.measures.find((m) => m.key === s.measure)?.label.toLowerCase() ?? "medida");
  }
  let needsDimension = false;
  if (s.groupBy) {
    plan.op = "group";
    plan.groupBy = s.groupBy;
    changes.push(`por ${dimLabel(source, s.groupBy).toLowerCase()}`);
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
    plan.present = s.chart === "bar" && source.dimensions.find((d) => d.key === plan.groupBy)?.series ? "line" : s.chart;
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
    source: keyOf(source),
  };
}
