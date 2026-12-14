import test from "node:test";
import assert from "node:assert/strict";
import { rowHref, rowClick } from "../universal/rowLink.js";

test("only plain navigation rows become links", () => {
  assert.equal(rowHref({ kind: "record", target: "/app/m/runly.inventory/inventory/1" }), "/app/m/runly.inventory/inventory/1");
  assert.equal(rowHref({ kind: "record", target: "/x", blocked: true }), null);
  assert.equal(rowHref({ kind: "intent", target: "/x" }), null);
  assert.equal(rowHref({ kind: "record", target: "https://evil.example" }), null);
  assert.equal(rowHref({ kind: "record", target: "/x", action: { type: "mirai" } }), null);
});

test("modified and middle clicks are left to the browser", () => {
  let ran = 0;
  const click = rowClick(() => { ran += 1; });
  const ev = (o) => ({ defaultPrevented: false, button: 0, preventDefault() { this.defaultPrevented = true; }, ...o });
  for (const o of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) { const e = ev(o); click(e); assert.equal(e.defaultPrevented, false); }
  assert.equal(ran, 0);
  const plain = ev({}); click(plain);
  assert.equal(ran, 1); assert.equal(plain.defaultPrevented, true);
});
