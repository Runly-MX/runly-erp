import test from "node:test";
import assert from "node:assert/strict";
import { createSseParser, createStreamAccumulator, createThinkFilter } from "../ai-stream.js";
import { chatComplete } from "../ai-client.js";

const sse = (chunks) => chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`).join("");
const delta = (content, extra = {}) => ({ id: "gen-1", model: "m", choices: [{ delta: { content }, finish_reason: null }], ...extra });

// A Response whose body arrives in the given pieces (split anywhere, even inside a line).
function streamed(text, { pieces = 7, failAfter = null } = {}) {
  const enc = new TextEncoder();
  const size = Math.ceil(text.length / pieces);
  let i = 0;
  return new Response(new ReadableStream({
    pull(ctrl) {
      if (failAfter != null && i >= failAfter) { ctrl.error(new Error("reset")); return; }
      if (i * size >= text.length) { ctrl.close(); return; }
      ctrl.enqueue(enc.encode(text.slice(i * size, (i + 1) * size)));
      i += 1;
    },
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

test("parser + accumulator: split chunks, comments, tool call deltas by index, usage from the last chunk", () => {
  const acc = createStreamAccumulator();
  const out = [];
  const p = createSseParser((d) => { if (d !== "[DONE]") out.push(acc.add(JSON.parse(d))); });
  const body = ": OPENROUTER PROCESSING\n\n" + sse([
    delta("Hola"), delta(" mundo"),
    { id: "gen-1", choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "show_", arguments: '{"a":' } }] } }] },
    { id: "gen-1", choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "records", arguments: "1}" } }] }, finish_reason: "tool_calls" }] },
    { id: "gen-1", choices: [], usage: { prompt_tokens: 10, completion_tokens: 3, cost: 0.0001 } },
    "[DONE]",
  ]);
  for (let i = 0; i < body.length; i += 5) p.feed(body.slice(i, i + 5));
  p.end();
  assert.deepEqual(out.filter(Boolean), ["Hola", " mundo"]);
  const m = acc.message();
  assert.equal(m.content, "Hola mundo");
  assert.deepEqual(m.tool_calls, [{ id: "c1", type: "function", function: { name: "show_records", arguments: '{"a":1}' } }]);
  assert.equal(acc.payload().usage.cost, 0.0001);
  assert.equal(acc.payload().id, "gen-1");
});

test("think filter hides reasoning even when tags are split", () => {
  const out = [];
  const f = createThinkFilter((t) => out.push(t));
  for (const piece of ["Ho", "la <thi", "nk>secreto</th", "ink> fin", " <"]) f(piece);
  f("b>");
  assert.equal(out.join(""), "Hola  fin <b>");
});

test("chatComplete streams deltas before resolving; missing usage stays null", async () => {
  const seen = [];
  let body;
  const out = await chatComplete({
    provider: "groq", baseUrl: "http://x", apiPath: "/c", model: "m", messages: [],
    fetchImpl: async (_u, init) => { body = JSON.parse(init.body); return streamed(sse([delta("Uno"), delta(" dos"), "[DONE]"])); },
    onDelta: (t) => seen.push(t),
  });
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.deepEqual(seen, ["Uno", " dos"]);
  assert.equal(out.message.content, "Uno dos");
  assert.equal(out.usage, null);
  assert.equal(out.streamed, true);
});

test("a stream cut after text is never retried: failure 'stream', partial kept, possibly charged", async () => {
  let calls = 0;
  const text = sse([delta("Parte"), delta(" uno"), delta(" dos"), delta(" tres")]);
  await assert.rejects(chatComplete({
    provider: "groq", baseUrl: "http://x", apiPath: "/c", model: "m", messages: [], retryDelayMs: 1,
    fetchImpl: async () => { calls += 1; return streamed(text, { pieces: 4, failAfter: 2 }); },
    onDelta: () => {},
  }), (err) => err.failure === "stream" && err.partial.startsWith("Parte") && err.charged === 1);
  assert.equal(calls, 1);
});

test("cancelling mid-stream: failure 'cancelled', no retry", async () => {
  const ac = new AbortController();
  let calls = 0;
  await assert.rejects(chatComplete({
    provider: "groq", baseUrl: "http://x", apiPath: "/c", model: "m", messages: [], retryDelayMs: 1, signal: ac.signal,
    fetchImpl: async (_u, init) => {
      calls += 1;
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(enc.encode(sse([delta("Hola")])));
          init.signal.addEventListener("abort", () => ctrl.error(new Error("aborted")));
        },
      }), { status: 200 });
    },
    onDelta: () => ac.abort(),
  }), (err) => err.failure === "cancelled" && err.status === 499);
  assert.equal(calls, 1);
});
