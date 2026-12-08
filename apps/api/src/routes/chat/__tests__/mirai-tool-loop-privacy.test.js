import test from "node:test";
import assert from "node:assert/strict";
import { runMiraiToolLoop } from "../mirai-tool-loop.js";

test("the run audit keeps the size of a web search, never its text", async () => {
  const toolLog = [];
  let round = 0;
  const callModel = async () => (round++ === 0
    ? { tool_calls: [{ id: "1", function: { name: "web_search", arguments: JSON.stringify({ query: "factura de Maria Lopez 4455" }) } }] }
    : { content: "listo" });
  await runMiraiToolLoop({ callModel, getTools: () => [], runTool: async () => ({ ok: true }), messages: [], ctx: {}, toolLog, clampToolResult: (r) => JSON.stringify(r), maxIterations: 4, tooManyStepsText: "x", emptyText: "y" });
  assert.equal(toolLog[0].name, "web_search");
  assert.equal(toolLog[0].queryChars, "factura de Maria Lopez 4455".length);
  assert.ok(!JSON.stringify(toolLog).includes("Maria"));
});
