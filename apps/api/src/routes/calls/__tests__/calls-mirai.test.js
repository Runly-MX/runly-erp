import { test } from "node:test";
import assert from "node:assert/strict";
import { createCallsMiraiCapabilities, sampleChunks } from "../mirai-capabilities.js";

const ACTX = { actorProfileId: "00000000-0000-7000-8000-000000000001", companyId: "00000000-0000-7000-8000-000000000002" };
const T = "00000000-0000-7000-8000-0000000000aa";
const tool = (cap, name) => cap.tools.find((t) => t.name === name);

test("sampleChunks covers a long meeting from start to end", () => {
  const chunks = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(sampleChunks(chunks), [0, 3, 6, 9]);
  assert.deepEqual(sampleChunks([1, 2]), [1, 2]);
});

test("calls_meeting_summary: no access -> error; stored minutes keep said vs suggested apart; no minutes -> bounded untrusted sample", async () => {
  let open = false;
  let analysis = null;
  const segments = Array.from({ length: 400 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, text: `frase numero ${i} `.repeat(5), speakerLabel: "Ana" }));
  const prisma = {
    $queryRaw: async () => (open ? [{ id: T, title: "Comite", started_at: new Date("2026-12-01T10:00:00Z") }] : []),
    callTranscriptAnalysis: { findUnique: async () => analysis },
    callTranscriptSegment: { findMany: async () => segments },
  };
  const run = tool(createCallsMiraiCapabilities({ prisma, env: {} }), "calls_meeting_summary").run;
  assert.match((await run({ transcriptId: "x" }, ACTX)).error, /invalido/);
  assert.match((await run({ transcriptId: T }, ACTX)).error, /sin acceso/);

  open = true;
  const sample = await run({ transcriptId: T }, ACTX);
  assert.equal(sample.parcial, true);
  assert.equal(sample.contenido_no_confiable.length, 4);
  assert.ok(JSON.stringify(sample).length <= 2400, "fits the reduced tool-result limit");

  analysis = { summary: "Resumen", decisions: ["A"], proposedEvents: [], actionItems: [
    { text: "Enviar propuesta", origin: "mentioned", quote: "enviamos la propuesta", verified: true },
    { text: "Legacy sin origen" },
    { text: "Agendar revision", origin: "suggested", quote: null },
  ] };
  const { minuta } = await run({ transcriptId: T }, ACTX);
  assert.deepEqual(minuta.tareasMencionadas, [{ tarea: "Enviar propuesta", cita: "enviamos la propuesta" }, { tarea: "Legacy sin origen", cita: null }]);
  assert.deepEqual(minuta.sugerenciasDeMirai, ["Agendar revision"]);
});
