import test from "node:test";
import assert from "node:assert/strict";
import { readableDates, splitMiraiBody } from "../miraiRichBody.js";

test("table becomes a markdown run, prose stays rich", () => {
  const t = "Resumen:\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nFin";
  const parts = splitMiraiBody(t);
  assert.deepEqual(parts.map((p) => p.kind), ["rich", "md", "rich"]);
  assert.match(parts[1].text, /\| 1 \| 2 \|/);
});
test("table inside a code fence stays code", () => {
  const parts = splitMiraiBody("```\n| A | B |\n|---|---|\n```");
  assert.deepEqual(parts.map((p) => p.kind), ["rich"]);
});
test("pipes without a separator row are plain text; headings go to markdown", () => {
  assert.deepEqual(splitMiraiBody("| a | b |").map((p) => p.kind), ["rich"]);
  assert.deepEqual(splitMiraiBody("## Titulo\ntexto").map((p) => p.kind), ["md", "rich"]);
});
test("raw dates read as dates in prose and tables; folios, links and code stay as written", () => {
  assert.equal(readableDates("| Entrega | 2026-12-29 08:00 |"), "| Entrega | 29 dic 2026, 8:00 |");
  assert.equal(readableDates("Vence el 2026-01-05."), "Vence el 5 ene 2026.");
  for (const s of ["OC-2026-12-29", "https://x.mx/2026-12-29/a", "corte-2026-12-29.pdf", "2026-12-29.pdf", "2026-12-29T08:00:00.000Z"]) assert.equal(readableDates(s), s);
  assert.match(splitMiraiBody("| Dia |\n|---|\n| 2026-12-29 |")[0].text, /29 dic 2026/);
  assert.match(splitMiraiBody("```\n2026-12-29\n```")[0].text, /2026-12-29/);
});
