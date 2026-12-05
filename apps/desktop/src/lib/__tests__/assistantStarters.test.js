import test from "node:test";
import assert from "node:assert/strict";
import { assistantStarters } from "../universal/assistantStarters.js";
import { buildUniversal } from "../universal/universalItems.js";

const keys = new Set(["runly.purchases", "runly.ledger", "runly.contacts"]);

test("a creation phrase offers the guided starter of a module the person has", () => {
  const out = assistantStarters("crear orden de compra", { moduleKeys: keys, miraiAvailable: true });
  assert.equal(out[0].id, "purchase-request");
});

test("creation outranks listing when the verb says create", () => {
  const ids = assistantStarters("nuevo contacto", { moduleKeys: keys, miraiAvailable: true }).map((s) => s.id);
  assert.deepEqual(ids, ["contact"]);
});

test("nothing without MirAI, without the module or without a match", () => {
  assert.equal(assistantStarters("crear contacto", { moduleKeys: keys, miraiAvailable: false }).length, 0);
  assert.equal(assistantStarters("crear vehiculo", { moduleKeys: keys, miraiAvailable: true }).length, 0);
  assert.equal(assistantStarters("zzz", { moduleKeys: keys, miraiAvailable: true }).length, 0);
});

test("the Home input shows them as a send-now MirAI row", () => {
  const { top } = buildUniversal({ mode: null, text: "registrar gasto", modules: [{ key: "runly.ledger", name: "Contabilidad" }], miraiAvailable: true });
  const row = top.find((s) => s.id === "assistant").items[0];
  assert.equal(row.action.send, true);
  assert.match(row.text, /confirme/);
});
