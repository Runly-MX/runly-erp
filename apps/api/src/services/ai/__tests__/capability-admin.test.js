import test from "node:test";
import assert from "node:assert/strict";
import { capabilityView, nextInstanceSettings, nextCompanySettings, checkKeys } from "../capability-admin.js";
import { decide } from "../../../routes/chat/mirai-enterprise-catalog.js";
import { aiSettingsSchema } from "../ai-settings.js";

const rt = (inst = {}, rows = {}) => { const s = aiSettingsSchema.parse(inst); return { settings: () => s, companyRow: (id) => rows[id] ?? null }; };
const ON = { MIRAI_UNIVERSAL_WRITES: "true", MIRAI_UNIVERSAL_READS: "true" };
const NEW = "inventory.item.custom_field.set";

test("a staged action needs instance enablement; a company can only remove", () => {
  assert.equal(decide(NEW, { env: ON, companyId: "a", runtime: rt() }).available, false);
  const r = rt({ capabilities: { enabled: [NEW] } }, { a: { mode: "inherit", settings: { capabilities: { disabled: [NEW] } } } });
  assert.equal(decide(NEW, { env: ON, companyId: "b", runtime: r }).available, true);
  assert.equal(decide(NEW, { env: ON, companyId: "a", runtime: r }).blockedBy, "company-disabled");
});

test("env master and explicit env list are never contradicted by the panel", () => {
  const r = rt({ capabilities: { enabled: [NEW] } });
  assert.equal(decide(NEW, { env: {}, companyId: "a", runtime: r }).available, false);
  assert.equal(decide(NEW, { env: { ...ON, MIRAI_WRITE_ACTIONS: "inventory.item.update" }, companyId: "a", runtime: r }).available, false);
});

test("only configurable keys are accepted; restricted and unknown ones are refused", () => {
  assert.ok(checkKeys(["inventory.items.bulk_update"]).error);
  assert.ok(checkKeys(["nope.nope"]).error);
  assert.ok(nextInstanceSettings(rt().settings(), { enabled: [NEW], disabled: [] }).next.capabilities.enabled.includes(NEW));
});

test("company payload never grants and keeps its own mode data", () => {
  const out = nextCompanySettings(null, { enabled: [NEW], disabled: [NEW] });
  assert.deepEqual(out.own.capabilities.enabled, []);
  assert.deepEqual(out.own.capabilities.disabled, [NEW]);
});

test("view marks restricted items as not configurable and counts availability", () => {
  const v = capabilityView({ runtime: rt({ capabilities: { enabled: [NEW] } }), env: ON });
  const items = v.modules.flatMap((m) => m.items);
  const it = items.find((i) => i.id === NEW);
  assert.equal(it.state.available, true);
  assert.ok(items.some((i) => i.configurable === false));
  assert.ok(v.summary.availableWrites >= 7);
});
