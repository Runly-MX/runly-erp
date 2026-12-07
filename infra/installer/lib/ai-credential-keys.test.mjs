import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureAiCredentialKeys } from "./ai-credential-keys.mjs";

test("AI_CREDENTIAL_KEYS is generated once and never replaced", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-keys-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, ".env");
  for (const start of ["A=1\n", "A=1\nAI_CREDENTIAL_KEYS=\nB=2\n", "AI_CREDENTIAL_KEYS=<AUTO_GENERATED_BY_SETUP>\n"]) {
    await fs.writeFile(file, start);
    assert.equal(await ensureAiCredentialKeys(file), "generated");
    const first = await fs.readFile(file, "utf8");
    assert.match(first, /^AI_CREDENTIAL_KEYS=k1:[A-Za-z0-9+/]{43}=$/m);
    assert.equal(first.match(/AI_CREDENTIAL_KEYS/g).length, 1);
    assert.equal(await ensureAiCredentialKeys(file), "kept");
    assert.equal(await fs.readFile(file, "utf8"), first);
  }
  await fs.writeFile(file, "AI_CREDENTIAL_KEYS=k1:existing,k2:other\n");
  assert.equal(await ensureAiCredentialKeys(file), "kept");
  assert.equal(await fs.readFile(file, "utf8"), "AI_CREDENTIAL_KEYS=k1:existing,k2:other\n");
});
