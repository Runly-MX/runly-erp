import assert from "node:assert/strict";
import { test } from "node:test";
import { createFleetLedgerBridge } from "../log-ledger-bridge.js";

function setup(patch = {}, { fail = false } = {}) {
  const entry = {
    enabled: true, ledger_transaction_id: null, liters: 40, total_cost: 900, odometer_km: 12000,
    station: "", day: "2027-01-05", plate: "ABC-123", driver_name: null, ...patch,
  };
  const movements = new Map();
  const calls = [];
  const prisma = {
    runlyModule: { findFirst: async () => ({ id: "m", status: "INSTALLED", enabled: true }) },
    companyModule: { findFirst: async () => null },
    instanceConfig: { findUnique: async () => ({ value: JSON.stringify({ accountId: "acc", categoryId: "cat", since: "2027-01-01" }) }) },
    $transaction: (run) => run(prisma),
    $queryRaw: async (strings, ...values) => (strings.join("").includes("FROM ledger_transaction")
      ? [movements.get(values[0])].filter(Boolean)
      : [{ ...entry }]),
    $executeRaw: async (_strings, id) => { entry.ledger_transaction_id = id; },
  };
  const createLedger = () => ({
    createTransaction: async ({ accountId, data }) => {
      if (fail) throw new Error("boom");
      calls.push(["create", data]);
      movements.set("tx1", { account_id: accountId, enabled: true });
      return { id: "tx1" };
    },
    updateTransaction: async ({ data }) => calls.push(["update", data]),
    setTransactionEnabled: async () => { movements.get("tx1").enabled = false; calls.push(["void"]); },
  });
  const bridge = createFleetLedgerBridge({ prisma, createLedger });
  return { entry, movements, calls, sync: () => bridge.sync({ companyId: "c", entryId: "e" }) };
}

test("posts once, then updates the linked movement and voids it", async () => {
  const { entry, calls, sync } = setup();
  assert.equal(await sync(), "posted");
  assert.equal(entry.ledger_transaction_id, "tx1");
  assert.deepEqual(calls[0][1], {
    fecha: "2027-01-05", nombre: "Combustible ABC-123", concepto: "40 L, km 12,000", retiro: 900, deposito: null, category_id: "cat",
  });
  assert.equal(await sync(), "updated");
  assert.equal("category_id" in calls[1][1], false);
  entry.enabled = false;
  assert.equal(await sync(), "voided");
  assert.equal(entry.ledger_transaction_id, null);
  assert.deepEqual(calls.map(([kind]) => kind), ["create", "update", "void"]);
});

test("leaves a movement voided by hand alone", async () => {
  const { movements, calls, sync } = setup({ ledger_transaction_id: "tx1" });
  movements.set("tx1", { account_id: "acc", enabled: false });
  assert.equal(await sync(), null);
  assert.equal(calls.length, 0);
});

test("ignores loads before the start date or without cost", async () => {
  for (const patch of [{ day: "2026-12-31" }, { total_cost: null }]) {
    const { calls, sync } = setup(patch);
    assert.equal(await sync(), null);
    assert.equal(calls.length, 0);
  }
});

test("a Ledger error is reported, not thrown", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal(await setup({}, { fail: true }).sync(), "failed");
});
