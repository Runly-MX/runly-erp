import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { editDistance, stem, tokenQuality } from "../universal/textMatch.js";
import { INTENTS, classifyQuery, draftActions, resolveIntents } from "../universal/intents.js";
import { SLASH_COMMANDS, mentionSuggestions, parseModuleMention, resolveSlash } from "../universal/commands.js";

const ALL = new Set(INTENTS.map((i) => i.moduleKey));
const top = (text, keys = ALL) => resolveIntents(text, keys)[0]?.intent.id ?? null;

test("plural stemming and bounded typos", () => {
  assert.equal(stem("pendientes"), stem("pendiente"));
  assert.equal(stem("reuniones"), stem("reunion"));
  assert.equal(editDistance("mensage", "mensaje", 1), 1);
  assert.equal(editDistance("tarae", "tarea", 1), 1);
  assert.equal(tokenQuality("men", "mensaje"), 0.85);
  assert.equal(tokenQuality("xy", "mensaje"), 0);
});

test("the briefing phrases resolve to the expected intent", () => {
  const cases = {
    "Mis mensajes": "messages",
    "Mis chats": "messages",
    Mensages: "messages",
    "Abrir conversaciones": "messages",
    "Mis tareas": "tasks",
    "Tareas pendientes": "tasks",
    "Crear nota": "new-note",
    "Nueva nota": "new-note",
    "Buscar equipo": "inventory-search",
    "Consultar inventario": "inventory",
    "Agendar reunión": "schedule-meeting",
    "Ver calendario": "calendar",
    "mensajes sin leer": "unread",
  };
  for (const [phrase, id] of Object.entries(cases)) assert.equal(top(phrase), id, phrase);
});

test("create verbs never resolve to open intents and vice versa", () => {
  assert.ok(!resolveIntents("crear nota", ALL).some((r) => r.intent.id === "notes"));
  assert.ok(!resolveIntents("mis notas", ALL).some((r) => r.intent.id === "new-note"));
});

test("scope intents keep the leftover words as the query", () => {
  const [hit] = resolveIntents("buscar equipo cisco", ALL);
  assert.equal(hit.intent.id, "inventory-search");
  assert.equal(hit.rest, "cisco");
});

test("intents of modules the person does not have never appear", () => {
  assert.equal(top("mis mensajes", new Set(["runly.notes"])), null);
  assert.equal(top("ver calendario", new Set()), null);
});

test("unrelated text yields no intent", () => {
  assert.equal(top("cisco catalyst 9200"), null);
  assert.equal(top("ana lopez"), null);
});

test("slash commands: exact, partial, aliases, text and module filter", () => {
  assert.equal(resolveSlash("nota comprar toner", ALL)[0].text, "comprar toner");
  assert.equal(resolveSlash("reunión", ALL)[0].command.name, "reunion");
  assert.equal(resolveSlash("junta", ALL)[0].command.name, "reunion");
  assert.ok(resolveSlash("ca", ALL).some((r) => r.command.name === "calendario"));
  assert.equal(resolveSlash("", ALL).length, SLASH_COMMANDS.length);
  assert.equal(resolveSlash("nota", new Set(["runly.chat"])).length, 0);
});

test("module mentions scope the rest of the text", () => {
  const modules = [{ key: "runly.inventory", name: "Inventario" }, { key: "runly.contacts", name: "Contactos" }];
  assert.deepEqual(parseModuleMention("Inventario Cisco", modules), { module: modules[0], rest: "Cisco" });
  assert.equal(parseModuleMention("Invent", modules), null);
  assert.equal(mentionSuggestions("inv", modules)[0].module.key, "runly.inventory");
  assert.equal(mentionSuggestions("mir", modules, { miraiAvailable: true })[0].type, "mirai");
  assert.ok(!mentionSuggestions("mir", modules).some((s) => s.type === "mirai"));
});

test("drafts: only for free sentences, only for available modules", () => {
  const keys = new Set(["runly.notes", "runly.projects"]);
  assert.deepEqual(draftActions("revisar contrato de renta", { moduleKeys: keys }).map((d) => d.type), ["draft-note", "draft-task"]);
  assert.equal(draftActions("dos palabras", { moduleKeys: keys }).length, 0);
  assert.equal(draftActions("revisar contrato de renta", { moduleKeys: keys, strongMatch: true }).length, 0);
  assert.ok(draftActions("revisar contrato de renta", { moduleKeys: new Set(), miraiAvailable: true }).every((d) => d.type === "mirai"));
});

test("identifier shapes", () => {
  assert.equal(classifyQuery("ana@example.com").kind, "email");
  assert.deepEqual(classifyQuery("ana@example.com").sources, ["contacts", "users", "employees"]);
  assert.equal(classifyQuery("ABC-123-D").kind, "plate");
  assert.equal(classifyQuery("OC-00123").kind, "folio");
  assert.equal(classifyQuery("FOC1234X0YZ").kind, "serial");
  assert.equal(classifyQuery("cisco switch").kind, null);
});

test("local classification p95 stays under 50 ms", () => {
  const phrases = ["mis mensajes", "Mensages", "tareas pendientes", "buscar equipo cisco", "crear nota", "revisar contrato de renta con ana", "FOC1234X0YZ", "agendar reunion"];
  const times = [];
  for (let i = 0; i < 400; i += 1) {
    const text = phrases[i % phrases.length];
    const t0 = performance.now();
    resolveIntents(text, ALL);
    resolveSlash(text, ALL);
    classifyQuery(text);
    draftActions(text, { moduleKeys: ALL });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  assert.ok(p95 < 50, `p95 ${p95.toFixed(3)} ms`);
});

test("search plan: skip command phrases, narrow mentions and identifiers", async () => {
  const { buildUniversal } = await import("../universal/universalItems.js");
  const modules = [...ALL].map((key) => ({ key, name: key.split(".").pop(), navigation: [] }));
  assert.equal(buildUniversal({ mode: null, text: "mis mensajes", modules }).search.skip, true);
  const unread = buildUniversal({ mode: null, text: "mensajes sin leer", modules });
  assert.deepEqual([unread.search.skip, unread.bottom.length], [true, 0]);
  assert.equal(buildUniversal({ mode: null, text: "notas", modules }).search.skip, false);
  const scoped = buildUniversal({ mode: null, text: "buscar equipo cisco", modules }).search;
  assert.deepEqual([scoped.text, scoped.moduleKey], ["cisco", "runly.inventory"]);
  assert.deepEqual(buildUniversal({ mode: "people", text: "ana", modules }).search.sources, ["contacts", "users", "employees"]);
  const mention = buildUniversal({ mode: "people", text: "inventory cisco", modules });
  assert.deepEqual([mention.search.moduleKey, mention.search.text, mention.top[0].items[0].kind], ["runly.inventory", "cisco", "scope"]);
  assert.deepEqual(buildUniversal({ mode: null, text: "ana@example.com", modules }).search.sources, ["contacts", "users", "employees"]);
  assert.equal(buildUniversal({ mode: "modules", text: "nota", modules }).top[0].items[0].action.type, "draft-note");
});

test("a bare 16-digit serial is not narrowed to people; a formatted phone still is", () => {
  assert.equal(classifyQuery("6136056931414308").sources, null);
  assert.deepEqual(classifyQuery("+52-81-8345-6700").sources, ["contacts", "users", "employees"]);
});
