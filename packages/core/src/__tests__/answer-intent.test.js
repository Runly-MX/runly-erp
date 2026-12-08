import test from "node:test";
import assert from "node:assert/strict";
import { answerIntent } from "../answer-intent.js";

test("answerIntent reads the shape of answer a question asks for", () => {
  const cases = {
    "cuántas laptops tenemos": "count",
    "Cuantos equipos hay en bodega?": "count",
    "cuántos equipos por marca": "group",
    "cuáles laptops tenemos": "list",
    "dónde está la laptop de Ana": "where",
    "compara Dell contra HP": "compare",
    "distribución de equipos por estado": "distribution",
    "muéstrame las fotos del equipo": "photos",
    "genera un informe de laptops": "report",
    "hola": null,
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(answerIntent(text), want, text);
});
