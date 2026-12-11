// Turns the deterministic intent layer into palette sections and a search plan
// for useCommandEngine (shared by the Home composer and Ctrl+K). Pure: node --test.
import { classifyQuery, draftActions, resolveIntents, PEOPLE_SOURCES } from "./intents.js";
import { mentionSuggestions, parseModuleMention, resolveSlash } from "./commands.js";
import { tokenize } from "./textMatch.js";
import { moduleContributions } from "./moduleContributions.js";
import { continueQuery, querySuggestions } from "./query/grammar.js";
import { assistantStarters } from "./assistantStarters.js";
import { resolveMiraiCommands } from "./miraiCommands.js";

function moduleOf(modules, key) {
  return modules.find((m) => m.key === key) ?? null;
}

function sourceLabel(module, subtitle) {
  const name = module?.name ?? "";
  return subtitle ? `${subtitle} · ${name}` : name;
}

function intentItem({ intent, text = "", modules, keyPrefix = "intent", titleOverride, subtitleOverride }) {
  const module = moduleOf(modules, intent.moduleKey);
  return {
    key: `${keyPrefix}:${intent.id}`,
    kind: "intent",
    title: titleOverride ?? intent.title,
    subtitle: sourceLabel(module, subtitleOverride ?? intent.subtitle),
    keywords: [],
    icon: intent.icon,
    color: module?.color,
    action: { ...intent.action, moduleKey: intent.moduleKey },
    text,
    target: null,
    blocked: false,
  };
}

function draftItem(draft, modules) {
  const module = moduleOf(modules, draft.moduleKey);
  return {
    key: `draft:${draft.type}`,
    kind: "intent",
    title: draft.title,
    subtitle: sourceLabel(module, draft.subtitle ?? (draft.type === "mirai" ? null : "Abre el editor, no guarda nada")),
    keywords: [],
    icon: draft.icon,
    color: module?.color,
    action: { type: draft.type, moduleKey: draft.moduleKey },
    text: draft.text,
    target: null,
    blocked: false,
  };
}

function scopeItem(module, rest) {
  return {
    key: `scope:${module.key}`,
    kind: "scope",
    title: rest ? `Buscar «${rest}» en ${module.name}` : `Buscar en ${module.name}`,
    subtitle: "Filtra la búsqueda por este módulo",
    keywords: [],
    icon: module.icon,
    color: module.color,
    scopeKey: module.key,
    text: rest,
    target: null,
    blocked: false,
  };
}

const MIRAI_ITEM = {
  key: "mention:mirai",
  kind: "intent",
  title: "MirAI",
  subtitle: "Abre el asistente, sin enviar nada",
  keywords: [],
  icon: "Sparkles",
  color: undefined,
  action: { type: "mirai", moduleKey: "runly.chat" },
  text: "",
  target: null,
  blocked: false,
};

function queryIcon(q) {
  if (q.action === "report") return "FileText";
  if (q.action === "export") return "FileSpreadsheet";
  if (q.plan.op === "duplicates") return "CopyCheck";
  if (q.plan.op === "count") return "Hash";
  if (q.plan.op === "list") return "List";
  return q.plan.present === "pie" ? "ChartPie" : q.plan.present === "line" ? "ChartLine" : "ChartColumn";
}

// Analytic rows (Home 2.1): a change of the query on screen, then new queries. kind "query"
// carries { plan, action, format, needsDimension, continuation }; the Home runs it, no AI.
// sources: the declarations the person may query (GET /home/query/sources), null while loading.
function queryItems(value, { modules, current, sources }) {
  if (!value || !sources?.length) return [];
  const sections = [];
  const colorOf = (plan) => moduleOf(modules, plan.module)?.color;
  const labelOf = (plan) => sources.find((s) => s.module === plan.module && s.entity === plan.entity)?.label ?? "";
  const next = continueQuery(value, current, sources);
  if (next) {
    sections.push({ id: "query-continue", title: "Consulta actual", items: [{
      key: "query:continue", kind: "query", title: next.needsDimension ? "Elegir por qué agrupar" : `Aplicar: ${next.title}`,
      subtitle: "Cambia la consulta en pantalla", keywords: [], icon: queryIcon(next), color: colorOf(next.plan),
      query: { ...next, continuation: true }, text: value, target: null, blocked: false,
    }] });
  }
  const fresh = querySuggestions(value, sources);
  if (fresh.length) {
    sections.push({ id: "query", title: next ? "Nueva consulta" : "Consultar", items: fresh.map((q, i) => ({
      key: `query:${i}`, kind: "query", title: q.title, subtitle: `Consulta · ${labelOf(q.plan)}${q.action === "report" ? " · Informe PDF" : q.action === "export" ? " · Exportar" : ""}`,
      keywords: [], icon: queryIcon(q), color: colorOf(q.plan), query: q, text: value, target: null, blocked: false,
    })) });
  }
  return sections;
}

// Returns { top, bottom, search } where `search` says what GET /search should run:
// { text, moduleKey, sources, skip }. `skip` is true when the text is clearly a
// command phrase ("mis mensajes"): no provider fan-out for it.
// `analytics` (Home composer only): { current, sources } adds query rows; current is the plan on screen or null.
export function buildUniversal({ mode, text, modules = [], miraiAvailable = false, scopeKey = null, analytics = null }) {
  const moduleKeys = new Set(modules.map((m) => m.key));
  const extra = moduleContributions(modules);
  const value = String(text ?? "").trim();
  const search = { text: value, moduleKey: scopeKey, sources: null, skip: false };
  const top = [];
  const bottom = [];

  if (mode === "modules") {
    const items = resolveSlash(value, moduleKeys, { extra }).map((hit) =>
      intentItem({
        intent: hit.intent,
        text: hit.text,
        modules,
        keyPrefix: `slash:${hit.command.name}`,
        titleOverride: hit.text && hit.command.takesText ? `${hit.intent.title} «${hit.text}»` : undefined,
        subtitleOverride: `/${hit.command.name} · ${hit.command.category}`,
      }),
    );
    // MirAI's wardrobe and game ("/hat", "/lentes", "/navidad", "/jugar"), in Spanish and English.
    // The games command is deterministic and never needs MirAI/AI; only the wardrobe does.
    {
      items.push(...resolveMiraiCommands(value.split(/\s+/)[0]).filter((c) => miraiAvailable || c.play).map((c) => ({
        key: `mirai-command:${c.id}`, kind: "costume", title: c.title, subtitle: `/${c.names[0]} · MirAI`,
        keywords: [], icon: c.icon, color: undefined, costume: c.costume ?? null, play: Boolean(c.play), random: Boolean(c.random), color: Boolean(c.color), target: null, blocked: false,
      })));
    }
    if (items.length) top.push({ id: "slash", title: "Comandos", items });
    return { top, bottom, search: { ...search, skip: true } };
  }

  if (mode === "people") {
    const mention = parseModuleMention(value, modules);
    if (mention) {
      top.push({ id: "mention", title: "Mención", items: [scopeItem(mention.module, mention.rest)] });
      return { top, bottom, search: { text: mention.rest, moduleKey: mention.module.key, sources: null, skip: mention.rest.length < 2 } };
    }
    const items = mentionSuggestions(value, modules, { miraiAvailable }).map((s) => (s.type === "mirai" ? MIRAI_ITEM : scopeItem(s.module, "")));
    if (items.length) top.push({ id: "mention", title: "Mencionar", items: items.slice(0, 6) });
    return { top, bottom, search: { ...search, sources: PEOPLE_SOURCES } };
  }

  if (mode || !value) return { top, bottom, search };

  if (analytics && !scopeKey) top.push(...queryItems(value, { modules, current: analytics.current ?? null, sources: analytics.sources ?? null }));

  // "Hacer con MirAI": guided creations and lightweight listings; MirAI proposes, the person confirms.
  const starters = assistantStarters(value, { moduleKeys, miraiAvailable });
  if (starters.length) {
    top.push({ id: "assistant", title: "Hacer con MirAI", items: starters.map((st) => ({
      key: `assistant:${st.id}`, kind: "intent", title: st.title,
      subtitle: sourceLabel(moduleOf(modules, st.moduleKey), st.mode === "create" ? "Te guía y pide tu confirmación" : "Respuesta en el chat"),
      keywords: [], icon: st.icon, color: moduleOf(modules, st.moduleKey)?.color,
      action: { type: "mirai", moduleKey: st.moduleKey, send: true }, text: st.prompt, target: null, blocked: false,
    })) });
  }

  const intents = resolveIntents(value, moduleKeys, { extra: extra.intents });
  const best = intents[0];
  if (intents.length) {
    top.push({
      id: "intents",
      title: "Sugerencias",
      items: intents.map((hit) =>
        hit.intent.action.type === "scope" && hit.rest
          ? { ...intentItem({ intent: hit.intent, text: hit.rest, modules, titleOverride: `${hit.intent.title}: «${hit.rest}»` }) }
          : intentItem({ intent: hit.intent, text: hit.rest, modules }),
      ),
    });
  }
  const phrased = tokenize(value).length >= 2;
  if (best?.intent.action.type === "scope" && best.rest) {
    search.text = best.rest;
    search.moduleKey = best.intent.moduleKey;
  } else if (best?.exact && phrased) {
    search.skip = true;
  } else {
    search.sources = classifyQuery(value).sources;
  }
  const drafts = draftActions(value, { moduleKeys, miraiAvailable, strongMatch: Boolean(best?.exact) });
  if (drafts.length) bottom.push({ id: "drafts", title: "Convertir en", items: drafts.map((d) => draftItem(d, modules)) });
  return { top, bottom, search };
}
