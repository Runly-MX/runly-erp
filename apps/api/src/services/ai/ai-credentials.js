// Gateway API keys (MirAI 2.0 Block D), sealed with AES-256-GCM like the ticketing vault:
// - Master keys live outside the database: AI_CREDENTIAL_KEYS="k2:<base64 32 bytes>,k1:<...>". The first one seals,
//   all of them open. Rotation: put a new key first, save each gateway key again from the admin screen (or call
//   reseal()), then drop the old key. Backup: the database rows are useless without the master keys; back them up
//   separately. Losing the master keys = enter the gateway key again.
// - The AAD binds a row to its variant AND its scope (instance, or one company: D-MT), so a ciphertext copied to the
//   other variant or to another company never opens. Instance rows keep the v1 AAD they were sealed with.
// - Without AI_CREDENTIAL_KEYS the admin screen cannot store keys (explicit "no configurado"); env keys still work.
// - Plaintext keys only leave this module towards the gateway transport. Never returned to the browser or logged.
import crypto from "node:crypto";

const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
export const CREDENTIAL_VARIANTS = ["openrouter", "vercel", "groq"];
const VARIANTS = CREDENTIAL_VARIANTS;
// Env keys are the INSTANCE keys: a company with its own configuration never reads them.
const ENV_KEYS = { openrouter: "OPENROUTER_API_KEY", vercel: "AI_GATEWAY_API_KEY", groq: "GROQ_API_KEY" };

export function parseMasterKeys(value) {
  const keys = [];
  for (const part of String(value ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const at = part.indexOf(":");
    const id = part.slice(0, at);
    const raw = Buffer.from(part.slice(at + 1), "base64");
    if (at < 1 || !KEY_ID.test(id) || raw.length !== 32) throw new Error("AI_CREDENTIAL_KEYS inválido: use id:base64 de 32 bytes separados por comas");
    if (keys.some((k) => k.id === id)) throw new Error(`AI_CREDENTIAL_KEYS repite la clave ${id}`);
    keys.push({ id, key: raw });
  }
  return keys;
}

const aad = (variant, companyId) => Buffer.from(companyId ? `runly.ai.credential:v2:company:${companyId}:${variant}` : `runly.ai.credential:v1:${variant}`);
export const fingerprintOf = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex").slice(0, 8);
const plausible = (secret) => typeof secret === "string" && secret.length >= 16 && secret.length <= 400 && !/\s/.test(secret);
const slot = (variant, companyId) => `${companyId ?? "-"}:${variant}`;
const fail = (message, status) => Object.assign(new Error(message), { status });

export function createAiCredentials({ prisma, env = process.env }) {
  let keys = [];
  let configError = null;
  try { keys = parseMasterKeys(env.AI_CREDENTIAL_KEYS); } catch (err) { configError = err.message; }
  const storageEnabled = keys.length > 0;
  // slot -> { secret, id, enabled } for every readable stored row. Replaced as a whole by warm() (every runtime
  // refresh), so a key changed by another API process is picked up within the refresh interval without a restart.
  let cache = new Map();
  let warmed = false;

  function seal(variant, companyId, secret) {
    const [{ id, key }] = keys;
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad(variant, companyId));
    const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return { keyId: id, nonce, ciphertext, tag: cipher.getAuthTag() };
  }
  function open(row) {
    const entry = keys.find((k) => k.id === row.key_id);
    if (!entry) return null; // master key rotated away: the stored key needs to be entered again
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", entry.key, row.nonce);
      decipher.setAAD(aad(row.variant, row.company_id ?? null));
      decipher.setAuthTag(row.tag);
      return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  const rows = () => prisma.$queryRawUnsafe(`SELECT id, variant, company_id, key_id, nonce, ciphertext, tag, fingerprint, enabled, updated_at FROM ai_credential`).catch(() => []);

  async function save(variant, secret, { companyId = null, actorProfileId = null } = {}) {
    if (!VARIANTS.includes(variant)) throw fail("Proveedor desconocido.", 400);
    if (!storageEnabled) throw fail("El almacenamiento cifrado de claves no está configurado en este servidor (AI_CREDENTIAL_KEYS). Configura la clave como variable de entorno.", 409);
    const value = String(secret ?? "").trim();
    if (!plausible(value)) throw fail("La clave no tiene un formato válido.", 400);
    const s = seal(variant, companyId, value);
    const target = companyId ? "(company_id, variant) WHERE company_id IS NOT NULL" : "(variant) WHERE company_id IS NULL";
    await prisma.$executeRawUnsafe(`
      INSERT INTO ai_credential (variant, company_id, key_id, nonce, ciphertext, tag, fingerprint, enabled, updated_by, updated_at)
      VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, true, $8::uuid, now())
      ON CONFLICT ${target} DO UPDATE SET key_id = EXCLUDED.key_id, nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext,
        tag = EXCLUDED.tag, fingerprint = EXCLUDED.fingerprint, enabled = true, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    variant, companyId, s.keyId, s.nonce, s.ciphertext, s.tag, fingerprintOf(value), actorProfileId);
    await warm();
    return { fingerprint: fingerprintOf(value) };
  }

  const scopeSql = (companyId) => (companyId ? "company_id = $2::uuid" : "company_id IS NULL AND $2::text IS NULL");
  async function remove(variant, { companyId = null } = {}) {
    await prisma.$executeRawUnsafe(`DELETE FROM ai_credential WHERE variant = $1 AND ${scopeSql(companyId)}`, variant, companyId);
    await warm();
  }
  // Deactivate without deleting (the fingerprint and history stay; new requests stop using it).
  async function setEnabled(variant, enabled, { companyId = null } = {}) {
    await prisma.$executeRawUnsafe(`UPDATE ai_credential SET enabled = $3, updated_at = now() WHERE variant = $1 AND ${scopeSql(companyId)}`, variant, companyId, Boolean(enabled));
    await warm();
  }

  async function warm() {
    const next = new Map();
    if (storageEnabled) {
      for (const row of await rows()) {
        const secret = open(row);
        if (secret) next.set(slot(row.variant, row.company_id ?? null), { secret, id: row.id, enabled: row.enabled });
      }
    }
    cache = next;
    warmed = true;
  }
  const entryOf = (variant, companyId) => { const e = cache.get(slot(variant, companyId ?? null)); return e?.enabled ? e : null; };

  // The key the transport uses. Instance scope: the stored one wins over the env one. Company scope: only its own
  // stored key, never the instance's (no automatic fallback between scopes).
  async function keyFor(variant, companyId = null) {
    if (!warmed && storageEnabled) await warm();
    return keyForSync(variant, companyId);
  }
  function keyForSync(variant, companyId = null) {
    const e = entryOf(variant, companyId);
    if (e) return e.secret;
    return companyId ? null : env[ENV_KEYS[variant]] || null;
  }
  // Non-secret reference for telemetry: the credential row id (null for an env key).
  const refOf = (variant, companyId = null) => entryOf(variant, companyId)?.id ?? null;
  const hasKeySync = (variant, companyId = null) => Boolean(keyForSync(variant, companyId));

  // What the admin may see: source and fingerprint, never the key.
  async function describe({ companyId = null } = {}) {
    const stored = storageEnabled ? (await rows()).filter((r) => (r.company_id ?? null) === companyId) : [];
    const out = {};
    for (const variant of VARIANTS) {
      const row = stored.find((r) => r.variant === variant);
      const opened = row ? open(row) != null : false;
      const envKey = companyId ? null : env[ENV_KEYS[variant]] || null;
      const useStored = row && opened && row.enabled;
      out[variant] = {
        source: useStored ? "stored" : envKey ? "env" : null,
        fingerprint: row && opened ? row.fingerprint : envKey ? fingerprintOf(envKey) : null,
        updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
        ...(row ? { enabled: row.enabled, id: row.id } : {}),
        ...(row && !opened ? { unreadable: true } : {}),
      };
    }
    return out;
  }

  // Rotation helper: re-seal every readable row with the current first master key.
  async function reseal() {
    let n = 0;
    for (const row of await rows()) {
      const secret = open(row);
      if (secret && row.key_id !== keys[0].id) { await save(row.variant, secret, { companyId: row.company_id ?? null }); n += 1; }
    }
    return n;
  }

  return { storageEnabled, configError, save, remove, setEnabled, keyFor, keyForSync, refOf, describe, reseal, warm, hasKeySync };
}
