// Gateway API keys (MirAI 2.0 Block D), sealed with AES-256-GCM like the ticketing vault:
// - Master keys live outside the database: AI_CREDENTIAL_KEYS="k2:<base64 32 bytes>,k1:<...>". The first one seals,
//   all of them open. Rotation: put a new key first, save each gateway key again from the admin screen (or call
//   reseal()), then drop the old key. Backup: the database rows are useless without the master keys; back them up
//   separately. Losing the master keys = enter the gateway key again.
// - The AAD binds a row to its variant, so a ciphertext copied to the other variant never opens.
// - Without AI_CREDENTIAL_KEYS the admin screen cannot store keys (explicit "no configurado"); env keys still work.
// - Plaintext keys only leave this module towards the gateway transport. Never returned to the browser or logged.
import crypto from "node:crypto";

const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
const VARIANTS = ["openrouter", "vercel"];
const ENV_KEYS = { openrouter: "OPENROUTER_API_KEY", vercel: "AI_GATEWAY_API_KEY" };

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

const aad = (variant) => Buffer.from(`runly.ai.credential:v1:${variant}`);
export const fingerprintOf = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex").slice(0, 8);
const plausible = (secret) => typeof secret === "string" && secret.length >= 16 && secret.length <= 400 && !/\s/.test(secret);

export function createAiCredentials({ prisma, env = process.env }) {
  let keys = [];
  let configError = null;
  try { keys = parseMasterKeys(env.AI_CREDENTIAL_KEYS); } catch (err) { configError = err.message; }
  const storageEnabled = keys.length > 0;
  const cache = new Map(); // variant -> plaintext | null (decrypted once per process, cleared on change)

  function seal(variant, secret) {
    const [{ id, key }] = keys;
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad(variant));
    const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return { keyId: id, nonce, ciphertext, tag: cipher.getAuthTag() };
  }
  function open(row) {
    const entry = keys.find((k) => k.id === row.key_id);
    if (!entry) return null; // master key rotated away: the stored key needs to be entered again
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", entry.key, row.nonce);
      decipher.setAAD(aad(row.variant));
      decipher.setAuthTag(row.tag);
      return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  async function rows() {
    return prisma.$queryRawUnsafe(`SELECT variant, key_id, nonce, ciphertext, tag, fingerprint, updated_at FROM ai_credential`).catch(() => []);
  }

  async function save(variant, secret, { actorProfileId = null } = {}) {
    if (!VARIANTS.includes(variant)) throw Object.assign(new Error("Gateway desconocido."), { status: 400 });
    if (!storageEnabled) throw Object.assign(new Error("El almacenamiento cifrado de claves no está configurado en este servidor (AI_CREDENTIAL_KEYS). Configura la clave como variable de entorno."), { status: 409 });
    const value = String(secret ?? "").trim();
    if (!plausible(value)) throw Object.assign(new Error("La clave no tiene un formato válido."), { status: 400 });
    const s = seal(variant, value);
    await prisma.$executeRawUnsafe(`
      INSERT INTO ai_credential (variant, key_id, nonce, ciphertext, tag, fingerprint, updated_by, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, now())
      ON CONFLICT (variant) DO UPDATE SET key_id = EXCLUDED.key_id, nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext,
        tag = EXCLUDED.tag, fingerprint = EXCLUDED.fingerprint, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    variant, s.keyId, s.nonce, s.ciphertext, s.tag, fingerprintOf(value), actorProfileId);
    cache.delete(variant);
    return { fingerprint: fingerprintOf(value) };
  }

  async function remove(variant) {
    await prisma.$executeRawUnsafe(`DELETE FROM ai_credential WHERE variant = $1`, variant);
    cache.delete(variant);
  }

  // The key the transport uses: the stored one wins over the env one of the same variant.
  async function keyFor(variant) {
    if (!cache.has(variant)) {
      const row = storageEnabled ? (await rows()).find((r) => r.variant === variant) : null;
      cache.set(variant, row ? open(row) : null);
    }
    return cache.get(variant) || env[ENV_KEYS[variant]] || null;
  }

  // What the admin may see: source and fingerprint, never the key.
  async function describe() {
    const stored = storageEnabled ? await rows() : [];
    const out = {};
    for (const variant of VARIANTS) {
      const row = stored.find((r) => r.variant === variant);
      const opened = row ? open(row) != null : false;
      const envKey = env[ENV_KEYS[variant]] || null;
      out[variant] = {
        source: row && opened ? "stored" : envKey ? "env" : null,
        fingerprint: row && opened ? row.fingerprint : envKey ? fingerprintOf(envKey) : null,
        updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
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
      if (secret && row.key_id !== keys[0].id) { await save(row.variant, secret); n += 1; }
    }
    return n;
  }

  // Synchronous view for availability checks (filled by warm()).
  const hasKeySync = (variant) => Boolean(cache.get(variant) || env[ENV_KEYS[variant]]);
  async function warm() { for (const v of VARIANTS) await keyFor(v); }

  return { storageEnabled, configError, save, remove, keyFor, describe, reseal, warm, hasKeySync };
}
