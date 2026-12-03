// Turns the deterministic intent layer into palette sections and a search plan
// for useCommandEngine (shared by the Home composer and Ctrl+K). Pure: node --test.
import { classifyQuery, draftActions, resolveIntents, PEOPLE_SOURCES } from "./intents.js";
import { mentionSuggestions, parseModuleMention, resolveSlash } from "./commands.js";
import { tokenize } from "./textMatch.js";
import { moduleContributions } from "./moduleContributions.js";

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

// Returns { top, bottom, search } where `search` says what GET /search should run:
// { text, moduleKey, sources, skip }. `skip` is true when the text is clearly a
// command phrase ("mis mensajes"): no provider fan-out for it.
export function buildUniversal({ mode, text, modules = [], miraiAvailable = false, scopeKey = null }) {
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
