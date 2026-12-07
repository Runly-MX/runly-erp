import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createAiCredentials, parseMasterKeys } from "../ai-credentials.js";
import { periodOf } from "../budget.js";

// Fake ai_credential table.
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    $queryRawUnsafe: async () => [...rows.values()],
    $executeRawUnsafe: async (sql, ...p) => {
      if (sql.includes("DELETE")) rows.delete(p[0]);
      else rows.set(p[0], { variant: p[0], key_id: p[1], nonce: p[2], ciphertext: p[3], tag: p[4], fingerprint: p[5], updated_at: new Date() });
    },
  };
}
const k = () => crypto.randomBytes(32).toString("base64");
const SECRET = "sk-or-v1-0123456789abcdef0123456789abcdef";

test("credentials: sealed at rest, stored key wins over env, describe never returns the key, rotation re-seals", async () => {
  assert.throws(() => parseMasterKeys("k1:short"));
  const db = fakeDb();
  const k1 = k();
  const creds = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}`, OPENROUTER_API_KEY: "sk-env-key-aaaaaaaaaaaaaaaa" } });
  assert.equal(await creds.keyFor("openrouter"), "sk-env-key-aaaaaaaaaaaaaaaa");
  await creds.save("openrouter", SECRET);
  const row = db.rows.get("openrouter");
  assert.ok(!row.ciphertext.toString("utf8").includes("sk-or"), "never plaintext at rest");
  assert.equal(await creds.keyFor("openrouter"), SECRET);
  const described = await creds.describe();
  assert.equal(described.openrouter.source, "stored");
  assert.ok(!JSON.stringify(described).includes(SECRET));
  // A row moved to the other variant does not open (AAD).
  db.rows.set("vercel", { ...row, variant: "vercel" });
  const fresh = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}` } });
  assert.equal(await fresh.keyFor("vercel"), null);
  db.rows.delete("vercel");
  // Rotation: new key first, reseal, the old key can be dropped.
  const rotated = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k2:${k()},k1:${k1}` } });
  assert.equal(await rotated.reseal(), 1);
  assert.equal(db.rows.get("openrouter").key_id, "k2");
  // Without master keys: storing refused, env still usable; an unreadable stored row is reported, not leaked.
  const none = createAiCredentials({ prisma: db, env: { AI_GATEWAY_API_KEY: "vck-env-0000000000000000" } });
  await assert.rejects(none.save("vercel", SECRET), (e) => e.status === 409);
  assert.equal(await none.keyFor("vercel"), "vck-env-0000000000000000");
  await assert.rejects(createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}` } }).save("openrouter", "short"), (e) => e.status === 400);
});

test("budget period follows the configured time zone", () => {
  const instant = new Date("2027-01-01T03:00:00Z");
  assert.equal(periodOf(instant, "America/Mexico_City"), "2026-12");
  assert.equal(periodOf(instant, "UTC"), "2027-01");
});
