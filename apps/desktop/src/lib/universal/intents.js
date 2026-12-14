// Deterministic intent registry for the universal input (Home composer + Ctrl+K).
// Each intent names the module it belongs to and a closed action; nothing here
// builds a route from typed text or calls a model. Pure: unit-tested with node --test.
import { bestQuality, meaningfulTokens } from "./textMatch.js";

const OPEN_VERBS = ["abrir", "ver", "ir", "mostrar", "revisar", "entrar", "listar"];
const CREATE_VERBS = ["crear", "nueva", "nuevo", "agregar", "anadir", "registrar", "escribir", "anotar", "hacer", "alta"];
const SEARCH_VERBS = ["buscar", "encontrar", "localizar"];
const SCHEDULE_VERBS = ["agendar", "programar", "planear", "organizar", ...CREATE_VERBS];

// action.type:
//   open   -> navigate to the module (optionally to one of its own fixed paths)
//   quick  -> run a registered quick action of the module (lib/quickActionRegistry)
//   draft-note / draft-task -> open the real editor prefilled, never saved on its own
//   scope  -> search only inside the module (the leftover words are the query)
//   unread -> unread conversations from the Chat cache (H3)
export const INTENTS = [
  { id: "unread", moduleKey: "runly.chat", title: "Mensajes sin leer", icon: "MessageSquareDot", verbs: OPEN_VERBS, terms: ["mensaje", "chat", "conversacion"], needs: ["leer", "leido", "nuevo", "pendiente", "unread", "sin"], action: { type: "unread", path: "/chat/inbox" } },
  { id: "messages", moduleKey: "runly.chat", title: "Abrir mensajes", subtitle: "Tus conversaciones", icon: "MessageSquare", verbs: OPEN_VERBS, terms: ["mensaje", "chat", "conversacion", "inbox", "bandeja", "platica"], action: { type: "open", path: "/chat/inbox" } },
  { id: "schedule-meeting", moduleKey: "runly.chat", title: "Programar reunión", subtitle: "Fecha, hora e invitaciones", icon: "CalendarPlus", create: true, verbs: SCHEDULE_VERBS, terms: ["reunion", "junta", "cita", "meeting", "videollamada"], action: { type: "quick", quickId: "meeting-schedule" } },
  { id: "new-note", moduleKey: "runly.notes", title: "Crear nota", subtitle: "Bloc de notas rápido", icon: "StickyNote", create: true, verbs: CREATE_VERBS, terms: ["nota", "apunte"], action: { type: "draft-note" } },
  { id: "notes", moduleKey: "runly.notes", title: "Ver notas", icon: "NotebookPen", verbs: OPEN_VERBS, terms: ["nota", "apunte", "notas"], action: { type: "open" } },
  { id: "new-task", moduleKey: "runly.projects", title: "Crear tarea", subtitle: "Abre el formulario de tarea", icon: "ListPlus", create: true, verbs: CREATE_VERBS, terms: ["tarea", "pendiente", "actividad"], action: { type: "draft-task" } },
  { id: "tasks", moduleKey: "runly.projects", title: "Ver mis tareas", subtitle: "Proyectos y tareas", icon: "ListChecks", verbs: OPEN_VERBS, terms: ["tarea", "pendiente", "proyecto", "actividad"], action: { type: "open" } },
  { id: "inventory-search", moduleKey: "runly.inventory", title: "Buscar en Inventario", icon: "Search", verbs: SEARCH_VERBS, verbRequired: true, terms: ["equipo", "inventario", "activo", "articulo", "computadora", "laptop"], action: { type: "scope" } },
  { id: "new-asset", moduleKey: "runly.inventory", title: "Registrar activo", subtitle: "Alta en Inventario", icon: "PackagePlus", create: true, verbs: CREATE_VERBS, terms: ["activo", "equipo", "articulo"], action: { type: "open", path: "/inventory/new" } },
  { id: "inventory", moduleKey: "runly.inventory", title: "Consultar inventario", icon: "Package", verbs: [...OPEN_VERBS, "consultar"], terms: ["inventario", "equipo", "activo"], action: { type: "open" } },
  { id: "calendar", moduleKey: "runly.calendar", title: "Ver calendario", icon: "CalendarDays", verbs: OPEN_VERBS, terms: ["calendario", "agenda", "evento"], action: { type: "open" } },
  { id: "files", moduleKey: "runly.files", title: "Abrir Archivos", icon: "FolderOpen", verbs: OPEN_VERBS, terms: ["archivo", "documento", "carpeta"], action: { type: "open" } },
  { id: "files-search", moduleKey: "runly.files", title: "Buscar en Archivos", icon: "Search", verbs: SEARCH_VERBS, verbRequired: true, terms: ["archivo", "documento", "pdf"], action: { type: "scope" } },
  { id: "contacts", moduleKey: "runly.contacts", title: "Ver contactos", icon: "Contact", verbs: OPEN_VERBS, terms: ["contacto", "cliente", "proveedor"], action: { type: "open" } },
];

const MIN_SCORE = 0.5;

// Scores one intent against the meaningful tokens. Every token must be a verb,
// a term or a required qualifier of the intent, or it is "left over" (a scope
// intent keeps the leftovers as its query; any other intent loses coverage).
function scoreIntent(intent, tokens) {
  let termHit = 0;
  let verbHit = false;
  let needHit = !intent.needs;
  let sum = 0;
  const leftovers = [];
  for (const token of tokens) {
    const term = bestQuality(token, intent.terms);
    const verb = bestQuality(token, intent.verbs ?? []);
    const need = intent.needs ? bestQuality(token, intent.needs) : 0;
    const q = Math.max(term, verb, need);
    if (q === 0) {
      leftovers.push(token);
      continue;
    }
    if (term >= verb && term >= need) termHit = Math.max(termHit, term);
    else if (verb >= need) verbHit = true;
    else needHit = true;
    sum += q;
  }
  if (!termHit || !needHit) return null;
  if (intent.verbRequired && !verbHit) return null;
  const typedCreate = tokens.some((t) => bestQuality(t, CREATE_VERBS) === 1 || bestQuality(t, ["agendar", "programar"]) === 1);
  if (intent.create && !verbHit) return null;
  if (!intent.create && typedCreate) return null;
  const matched = tokens.length - leftovers.length;
  const covered = intent.action.type === "scope" ? sum / Math.max(matched, 1) : sum / tokens.length;
  return { score: covered, leftovers };
}

// "mis mensajes" -> [{ intent: messages, score: 1, exact: true, rest: "" }]. Only
// intents of modules in `moduleKeys` (installed + authorized) are returned.
export function resolveIntents(text, moduleKeys, { limit = 3, extra = [] } = {}) {
  const tokens = meaningfulTokens(text);
  if (tokens.length === 0 || tokens.length > 8) return [];
  const allowed = moduleKeys instanceof Set ? moduleKeys : new Set(moduleKeys ?? []);
  const out = [];
  for (const intent of [...INTENTS, ...extra]) {
    if (!allowed.has(intent.moduleKey)) continue;
    const res = scoreIntent(intent, tokens);
    if (!res || res.score < MIN_SCORE) continue;
    out.push({ intent, score: res.score, exact: res.leftovers.length === 0 && res.score >= 0.7, rest: res.leftovers.join(" ") });
  }
  // The first intent of a module wins over its weaker siblings ("unread" vs "messages" when both fit equally).
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---- free-text drafts ------------------------------------------------------------

// A sentence that is not a command ("revisar contrato de renta con Ana") can become
// a note, a task or a MirAI question: offered, never executed while typing.
export function draftActions(text, { moduleKeys, miraiAvailable = false, strongMatch = false }) {
  const clean = String(text ?? "").trim().replace(/\s+/g, " ");
  const words = clean.split(" ").filter(Boolean);
  if (strongMatch || words.length < 3 || clean.length > 300) return [];
  const allowed = moduleKeys instanceof Set ? moduleKeys : new Set(moduleKeys ?? []);
  const label = clean.length > 60 ? `${clean.slice(0, 57)}...` : clean;
  const out = [];
  if (allowed.has("runly.notes")) out.push({ type: "draft-note", moduleKey: "runly.notes", title: `Crear nota «${label}»`, icon: "StickyNote", text: clean });
  if (allowed.has("runly.projects")) out.push({ type: "draft-task", moduleKey: "runly.projects", title: `Crear tarea «${label}»`, icon: "ListPlus", text: clean });
  if (miraiAvailable) out.push({ type: "mirai", moduleKey: "runly.chat", title: "Preguntar a MirAI", subtitle: "Abre MirAI con este texto, sin enviarlo", icon: "Sparkles", text: clean });
  return out;
}

// ---- identifiers -------------------------------------------------------------------

const PEOPLE_SOURCES = ["contacts", "users", "employees"];

// Recognizes the shape of an identifier so the search can ask only the providers
// that hold it. Anything unsure keeps every source (null).
export function classifyQuery(text) {
  const t = String(text ?? "").trim();
  if (!t || /\s/.test(t)) return { kind: null, sources: null };
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(t)) return { kind: "email", sources: PEOPLE_SOURCES };
  // A bare run of digits (a 16-digit serial, a folio) is not narrowed to people: it may be a phone or an identifier.
  if (/^\+?[\d\s()-]{8,}$/.test(t) && /[+\s()-]/.test(t) && t.replace(/\D/g, "").length >= 8) return { kind: "phone", sources: PEOPLE_SOURCES };
  const compact = t.replace(/-/g, "");
  if (/^[a-z]{3}\d{3,4}[a-z]?$/i.test(compact) || /^[a-z]{1,3}-?\d{2,3}-?[a-z]{1,3}$/i.test(t)) return { kind: "plate", sources: null };
  if (/^(oc|po|fac|f|inv|req|sol|cot)[-_]?\d{2,}$/i.test(t)) return { kind: "folio", sources: null };
  if (/\d/.test(t) && /[a-z]/i.test(t) && t.length >= 5) return { kind: "serial", sources: null };
  return { kind: null, sources: null };
}

// A sentence that is an instruction or a question to a person (not a search term): Home then continues with MirAI first and
// drops the generic suggestions (quick actions, module pages, help articles) that only match its words by chance.
// Pure text, no request: it only reorders what the composer already has.
const REQUEST_WORDS = /\b(?:actualiz|modific|cambi|edit|pon|ponle|ponme|agreg|anad|asign|corrig|registr|cre[ae]|elimin|borr|marc|muev|mov|dale|haz|genera|muestr|dime|dame|quiero|necesito|puedes|podrias|podria|ayud|tengo este|tengo esta|va en|esta en|debe|deberia|falto)\w*/;
export function isNaturalRequest(text) {
  const t = String(text ?? "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (t.split(/\s+/).length < 3 || /^[/@#>?]/.test(t)) return false;
  return REQUEST_WORDS.test(t);
}

export { PEOPLE_SOURCES };
