import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createAiCredentials, parseMasterKeys } from "../ai-credentials.js";
import { periodOf } from "../budget.js";

// Fake ai_credential table (rows keyed by scope + variant).
function fakeDb() {
  const rows = new Map();
  const key = (variant, companyId) => `${companyId ?? "-"}:${variant}`;
  return {
    rows,
    $queryRawUnsafe: async () => [...rows.values()],
    $executeRawUnsafe: async (sql, ...p) => {
      if (sql.includes("DELETE")) rows.delete(key(p[0], p[1]));
      else if (sql.includes("SET enabled")) rows.get(key(p[0], p[1])).enabled = p[2];
      else rows.set(key(p[0], p[1]), { id: `id-${rows.size + 1}`, variant: p[0], company_id: p[1], key_id: p[2], nonce: p[3], ciphertext: p[4], tag: p[5], fingerprint: p[6], enabled: true, updated_at: new Date() });
    },
  };
}
const k = () => crypto.randomBytes(32).toString("base64");
const SECRET = "sk-or-v1-0123456789abcdef0123456789abcdef";
const A = "01900000-0000-7000-8000-00000000000a", B = "01900000-0000-7000-8000-00000000000b";

test("credentials: sealed at rest, stored key wins over env, describe never returns the key, rotation re-seals", async () => {
  assert.throws(() => parseMasterKeys("k1:short"));
  const db = fakeDb();
  const k1 = k();
  const creds = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}`, OPENROUTER_API_KEY: "sk-env-key-aaaaaaaaaaaaaaaa" } });
  assert.equal(await creds.keyFor("openrouter"), "sk-env-key-aaaaaaaaaaaaaaaa");
  await creds.save("openrouter", SECRET);
  const row = db.rows.get("-:openrouter");
  assert.ok(!row.ciphertext.toString("utf8").includes("sk-or"), "never plaintext at rest");
  assert.equal(await creds.keyFor("openrouter"), SECRET);
  const described = await creds.describe();
  assert.equal(described.openrouter.source, "stored");
  assert.ok(!JSON.stringify(described).includes(SECRET));
  // A row moved to the other variant does not open (AAD).
  db.rows.set("-:vercel", { ...row, variant: "vercel" });
  const fresh = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}` } });
  assert.equal(await fresh.keyFor("vercel"), null);
  db.rows.delete("-:vercel");
  // Rotation: new key first, reseal, the old key can be dropped.
  const rotated = createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k2:${k()},k1:${k1}` } });
  assert.equal(await rotated.reseal(), 1);
  assert.equal(db.rows.get("-:openrouter").key_id, "k2");
  // Without master keys: storing refused, env still usable; an unreadable stored row is reported, not leaked.
  const none = createAiCredentials({ prisma: db, env: { AI_GATEWAY_API_KEY: "vck-env-0000000000000000" } });
  await assert.rejects(none.save("vercel", SECRET), (e) => e.status === 409);
  assert.equal(await none.keyFor("vercel"), "vck-env-0000000000000000");
  await assert.rejects(createAiCredentials({ prisma: db, env: { AI_CREDENTIAL_KEYS: `k1:${k1}` } }).save("openrouter", "short"), (e) => e.status === 400);
});

test("credentials by company: isolated, never the instance key, a copied ciphertext never opens, disable and replace apply at once", async () => {
  const db = fakeDb();
  const env = { AI_CREDENTIAL_KEYS: `k1:${k()}`, OPENROUTER_API_KEY: "sk-instance-env-aaaaaaaaaaaa", GROQ_API_KEY: "gsk-instance-env-aaaaaaaaaaaa" };
  const creds = createAiCredentials({ prisma: db, env });
  const KA = "sk-or-v1-company-a-0123456789abcdef", KB = "sk-or-v1-company-b-0123456789abcdef";
  await creds.save("openrouter", KA, { companyId: A });
  await creds.save("openrouter", KB, { companyId: B });
  assert.equal(creds.keyForSync("openrouter", A), KA);
  assert.equal(creds.keyForSync("openrouter", B), KB);
  assert.equal(creds.keyForSync("openrouter", null), "sk-instance-env-aaaaaaaaaaaa", "the instance keeps its own key");
  // A company without its own key gets nothing: no automatic fallback to the instance's env or stored key.
  assert.equal(creds.keyForSync("openrouter", "01900000-0000-7000-8000-00000000000c"), null);
  assert.equal(creds.keyForSync("groq", A), null);
  assert.equal(creds.hasKeySync("groq", null), true);
  // Copying A's sealed row to B (same variant) does not open: the AAD carries the company.
  db.rows.set(`${B}:vercel`, { ...db.rows.get(`${A}:openrouter`), variant: "vercel", company_id: B });
  db.rows.set(`${B}:openrouter`, { ...db.rows.get(`${A}:openrouter`), company_id: B });
  const fresh = createAiCredentials({ prisma: db, env });
  await fresh.warm();
  assert.equal(fresh.keyForSync("openrouter", B), null, "a ciphertext copied between companies is unreadable");
  assert.equal(fresh.keyForSync("openrouter", A), KA);
  // describe never leaks the key, and shows a company only its own rows.
  assert.ok(!JSON.stringify(await creds.describe({ companyId: A })).includes(KA));
  assert.equal((await creds.describe({ companyId: A })).groq.source, null, "the instance Groq key is not the company's");
  // Disable stops new requests using it; replace takes effect without a restart; the telemetry reference is not secret.
  const ref = creds.refOf("openrouter", A);
  assert.ok(ref);
  await creds.setEnabled("openrouter", false, { companyId: A });
  assert.equal(creds.keyForSync("openrouter", A), null);
  await creds.save("openrouter", "sk-or-v1-company-a-NEW-0123456789abc", { companyId: A });
  assert.equal(creds.keyForSync("openrouter", A), "sk-or-v1-company-a-NEW-0123456789abc");
  await creds.remove("openrouter", { companyId: A });
  assert.equal(creds.keyForSync("openrouter", A), null);
  assert.equal(creds.keyForSync("openrouter", null), "sk-instance-env-aaaaaaaaaaaa", "removing a company key never touches the instance's");
});

test("budget period follows the configured time zone", () => {
  const instant = new Date("2027-01-01T03:00:00Z");
  assert.equal(periodOf(instant, "America/Mexico_City"), "2026-12");
  assert.equal(periodOf(instant, "UTC"), "2027-01");
});
