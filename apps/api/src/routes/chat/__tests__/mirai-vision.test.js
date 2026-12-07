import test from "node:test";
import assert from "node:assert/strict";
import { imageParts, lookAtImage, normalizeVision } from "../mirai-vision.js";
import { estimateRequestTokens, IMAGE_TOKENS } from "../../../services/ai/ai-usage.js";

test("normalizeVision: serials/models/amounts never accepted from inference; recognized needs evidence", () => {
  const out = normalizeVision('respuesta: {"summary":"Switch","recognized":[{"field":"Marca","value":"Cisco","evidence":"logo frontal"},{"field":"Número de serie","value":"FOC123","evidence":""}],"inferred":[{"field":"Modelo","value":"C9200","reason":"forma"},{"field":"Tipo","value":"switch de red","reason":"puertos"}],"unverifiable":[],"needsReview":false}');
  assert.deepEqual(out.recognized.map((r) => r.field), ["Marca"]);
  assert.deepEqual(out.inferred.map((r) => r.field), ["Tipo"]);
  assert.deepEqual(out.unverifiable.map((r) => r.field).sort(), ["Modelo", "Número de serie"]);
  assert.equal(out.needsReview, true);
  assert.equal(normalizeVision("no json"), null);
});

test("imageParts: at most 2, only jpeg/png/webp within 1.5 MB; images cost a flat token estimate", () => {
  const small = { mime: "image/jpeg", data: "QUJD" };
  assert.equal(imageParts([small, small, small]).length, 2);
  assert.equal(imageParts([{ mime: "image/gif", data: "QUJD" }]).length, 0);
  assert.equal(imageParts([{ mime: "image/png", data: "A".repeat(2.1 * 1024 * 1024) }]).length, 0);
  const tokens = estimateRequestTokens([{ role: "user", content: [{ type: "text", text: "abc" }, ...imageParts([small])] }]);
  assert.ok(tokens >= IMAGE_TOKENS && tokens < IMAGE_TOKENS + 20);
});

test("lookAtImage: no image -> error without calling the model; a card is kept for the answer", async () => {
  let called = 0;
  const call = async () => { called += 1; return { content: '{"summary":"ok","recognized":[{"field":"Marca","value":"HP","evidence":"etiqueta"}]}' }; };
  assert.ok((await lookAtImage({ question: "q" }, { images: [] }, call)).error);
  assert.equal(called, 0);
  const ctx = { images: [{ refId: "abcdefgh1", name: "foto.jpg", mime: "image/jpeg", data: "QUJD" }] };
  const r = await lookAtImage({ question: "¿qué equipo es?" }, ctx, call);
  assert.equal(r.recognized[0].value, "HP");
  assert.equal(ctx.visionCards[0].images[0], "foto.jpg");
});
