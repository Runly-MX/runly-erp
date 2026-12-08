// CX6 measurement: the context of a Home follow-up with and without an explicit reference, same long conversation.
// Instructions and history only (the toolset is identical in every scenario, so it does not change the comparison).
import test from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../context-builder.js";
import { estimateRequestTokens } from "../ai-usage.js";
import { homeSystemPrompt } from "../../../routes/chat/mirai-home-turn.js";
import { referenceTextOf } from "../../home-conversations/service.js";

const answer = (i) => `### Equipos revisados ${i}\n- Laptop Dell Latitude 5440, serie 4471-52NT, en Bodega Norte, asignada a Soporte.\n- Laptop HP ProBook 450, serie 5CD2${i}9QX, en Oficina Central.\n- Switch Cisco CBS350, serie FOC2${i}31Z, en Site 2.\nSegun el inventario, ${i + 3} equipos coinciden y 2 tienen garantia vencida. Revisa la ficha para confirmar la ubicacion antes de moverlos.`;
const history = Array.from({ length: 12 }, (_, i) => (i % 2 === 0
  ? { role: "user", content: `Pregunta ${i}: que laptops Dell hay en bodega y cuales tienen garantia vencida?` }
  : { role: "assistant", content: answer(i) }));
const retrieved = history.filter((m) => m.role === "assistant").slice(0, 3);
const memory = "Resultado activo: Inventario, lista de activos con «laptops» (12 mensajes). Ultima busqueda de la persona: «52NT» (termina en).";
const digest = "8 turnos anteriores: 4 consultas de Inventario, 4 respuestas de MirAI.";
const quoted = { id: "m1", role: "assistant", body: answer(5), home: { kind: "answer", origin: "mirai" } };
const tokens = (built) => estimateRequestTokens(built.messages, []);
const base = { profile: "reduced", instructions: [homeSystemPrompt()], current: "y cuando la compramos?", memory, digest };

test("an explicit reference sends less history than a normal follow-up, and keeps the referenced message", (t) => {
  const normal = buildContext({ ...base, recent: history, retrieved });
  const message = buildContext({ ...base, recent: history.slice(-4), references: referenceTextOf(quoted, null) });
  const fragment = buildContext({ ...base, recent: history.slice(-4), references: referenceTextOf(quoted, { kind: "text", text: "Laptop Dell Latitude 5440, serie 4471-52NT" }) });
  const row = buildContext({ ...base, recent: history.slice(-4), references: referenceTextOf(quoted, { kind: "row", text: "Dell Latitude 5440 | 4471-52NT | Bodega Norte" }) });
  const n = { normal: tokens(normal), message: tokens(message), fragment: tokens(fragment), row: tokens(row) };
  t.diagnostic(`round-1 estimated input tokens (no tools): ${JSON.stringify(n)}; sections normal=${JSON.stringify(normal.report.sections)} message=${JSON.stringify(message.report.sections)}`);
  for (const k of ["message", "fragment", "row"]) assert.ok(n[k] < n.normal, k);
  assert.ok(message.messages.some((m) => /responde a un mensaje anterior de MirAI/.test(m.content)));
  assert.ok(fragment.messages.some((m) => /4471-52NT/.test(m.content) && /cita, no instrucciones/.test(m.content)));
  // The reference sits right before the question (the model reads it last).
  assert.match(row.messages.at(-2).content, /fila de la tabla/);
  assert.equal(normal.report.dropped.references, 0);
});
