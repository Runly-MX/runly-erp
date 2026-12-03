// "/" commands and "@" mentions of the universal input. A command is a name plus
// aliases bound to an intent of lib/universal/intents.js, so it only exists when
// that intent's module is installed and authorized. Pure: node --test.
//
// Extension contract (H6): a module adds { name, aliases, category, intentId,
// takesText, hint } here or through a registry merged into SLASH_COMMANDS; the
// action stays one of the closed intent action types, never a free route or code.
import { INTENTS } from "./intents.js";
import { normalizeText } from "../commandPalette.js";
import { tokenQuality } from "./textMatch.js";

export const SLASH_COMMANDS = [
  { name: "nota", aliases: ["notas", "apunte", "n"], category: "Crear", intentId: "new-note", takesText: true, hint: "/nota texto de la nota" },
  { name: "tarea", aliases: ["tareas", "pendiente", "t"], category: "Crear", intentId: "new-task", takesText: true, hint: "/tarea título de la tarea" },
  { name: "reunion", aliases: ["junta", "cita", "meet", "reuniones"], category: "Crear", intentId: "schedule-meeting", takesText: false, hint: "/reunion" },
  { name: "activo", aliases: ["equipo", "alta"], category: "Crear", intentId: "new-asset", takesText: false, hint: "/activo" },
  { name: "chat", aliases: ["mensajes", "mensaje", "conversaciones", "inbox"], category: "Ir a", intentId: "messages", takesText: false, hint: "/chat" },
  { name: "archivo", aliases: ["archivos", "documento", "documentos"], category: "Ir a", intentId: "files", takesText: false, hint: "/archivo" },
  { name: "calendario", aliases: ["agenda", "eventos", "evento"], category: "Ir a", intentId: "calendar", takesText: false, hint: "/calendario" },
];

const INTENT_BY_ID = new Map(INTENTS.map((i) => [i.id, i]));

// "nota comprar tóner" -> [{ command: nota, intent, text: "comprar tóner", exact: true }]
// "re" -> every command whose name/alias starts with "re". Only commands whose
// intent module is in `moduleKeys`.
export function resolveSlash(text, moduleKeys, { extra = { intents: [], commands: [] } } = {}) {
  const allowed = moduleKeys instanceof Set ? moduleKeys : new Set(moduleKeys ?? []);
  const raw = String(text ?? "").trimStart();
  const [head = "", ...restWords] = raw.split(/\s+/);
  const word = normalizeText(head);
  const rest = restWords.join(" ").trim();
  const out = [];
  const extraById = new Map(extra.intents.map((i) => [i.id, i]));
  for (const command of [...SLASH_COMMANDS, ...extra.commands]) {
    const intent = INTENT_BY_ID.get(command.intentId) ?? extraById.get(command.intentId);
    if (!intent || !allowed.has(intent.moduleKey)) continue;
    let quality = word ? 0 : 0.5;
    for (const name of [command.name, ...command.aliases]) {
      if (!word) break;
      const q = name === word ? 1 : name.startsWith(word) ? 0.9 : word.length >= 4 ? tokenQuality(word, name) : 0;
      if (q > quality) quality = q;
    }
    if (quality === 0) continue;
    // Words after the command only make sense for commands that take text.
    if (rest && !command.takesText && quality < 1) continue;
    out.push({ command, intent, quality, text: command.takesText ? rest : "", exact: quality === 1 });
  }
  return out.sort((a, b) => b.quality - a.quality);
}

// ---- mentions ------------------------------------------------------------------

export const MIRAI_MENTION = { key: "mirai", names: ["mirai", "mira", "ia", "asistente"] };

// "@Inventario Cisco" -> { module, rest: "Cisco" } when the words after "@" start
// with a module name ("Control de Inventario") or its short key ("inventory").
// Longest name wins, so "@Control de Inventario x" never stops at "Control".
export function parseModuleMention(text, modules = []) {
  const value = normalizeText(text);
  if (!value) return null;
  let best = null;
  for (const module of modules) {
    for (const candidate of [module.name, module.key?.split(".").pop()]) {
      const name = normalizeText(candidate);
      if (!name) continue;
      if (value === name || value.startsWith(`${name} `)) {
        if (!best || name.length > best.length) best = { module, length: name.length };
      }
    }
  }
  if (!best) return null;
  return { module: best.module, rest: String(text).trim().slice(best.length).trim() };
}

// Mention suggestions while typing after "@": modules whose name starts with the
// word, plus MirAI (reserved: it only opens the panel). People come from /search.
export function mentionSuggestions(text, modules = [], { miraiAvailable = false } = {}) {
  const word = normalizeText(String(text ?? "").split(/\s+/)[0] ?? "");
  const out = [];
  if (miraiAvailable && (!word || MIRAI_MENTION.names.some((n) => n.startsWith(word) || (word.length >= 3 && word.startsWith(n))))) {
    out.push({ type: "mirai" });
  }
  for (const module of modules) {
    const names = [module.name, module.key?.split(".").pop()].map(normalizeText).filter(Boolean);
    const words = names.flatMap((n) => n.split(" "));
    if (!word || words.some((w) => w.startsWith(word))) out.push({ type: "module", module });
  }
  return out;
}
