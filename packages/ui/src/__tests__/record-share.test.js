import assert from "node:assert/strict";
import { test } from "node:test";
import { qrFileName, recordShareUrl } from "../lib/record-share.js";

test("recordShareUrl makes an absolute link without query or hash", () => {
  assert.equal(recordShareUrl("/app/m/fleet/1?tab=x#y", "https://erp.example.com"), "https://erp.example.com/app/m/fleet/1");
  assert.equal(recordShareUrl("https://a.example.com/x?q=1", "https://erp.example.com"), "https://a.example.com/x");
  assert.equal(recordShareUrl(null, "https://erp.example.com"), null);
});

test("qrFileName slugs the title", () => {
  assert.equal(qrFileName("Camión #12 / Norte"), "qr-camion-12-norte.png");
  assert.equal(qrFileName("  "), "qr-registro.png");
});
