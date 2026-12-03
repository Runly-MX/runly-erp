import test from "node:test";
import assert from "node:assert/strict";
import { splitMiraiBody } from "../miraiRichBody.js";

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
