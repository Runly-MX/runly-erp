// Lab identity for private E2E API instances (Runly Bump F06-AFI). When an API is started with RUNLY_LAB_ID, /health also
// reports that id and a fingerprint of the database it is connected to, so a lab can prove which server and which
// database it talks to before it signs anyone in. Without the variable (every real deployment) nothing changes.
// The fingerprint is a truncated hash of host, port and database name: never the URL, user or password.
import { createHash } from 'node:crypto';

const LAB_ID_RE = /^[A-Za-z0-9-]{16,64}$/;

export function dbFingerprint(databaseUrl) {
  try {
    const u = new URL(String(databaseUrl ?? ''));
    if (!u.hostname) return null;
    return createHash('sha256').update(`${u.hostname.toLowerCase()}:${u.port || '5432'}${u.pathname}`).digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

// -> { id, db } or null. Ignored in production and when the id is malformed.
export function labIdentity(env = process.env) {
  const id = env.RUNLY_LAB_ID;
  if (!id || !LAB_ID_RE.test(id) || env.NODE_ENV === 'production') return null;
  return { id, db: dbFingerprint(env.DATABASE_URL) };
}
