// F02-E: recovery of a REVOKED terminal's pending commercial operations (P0). Revocation stops ordinary sync (410) but
// must never destroy legitimate sales. Protocol, separate from sync:
//  1. An administrator authorizes ONE recovery for the device (reason recorded). The instance creates an X25519 key
//     pair and signs a token {recoveryId, deviceId, companyId, recoveryKey, exp} with its signing key.
//  2. The device verifies the token against its pinned trust, packs every operation the instance has not acknowledged
//     (with the receipt attachments), encrypts the package to the recovery key (X25519 + HKDF-SHA256 + AES-256-GCM)
//     and signs it with its own device key (possession proof survives revocation; the grant does not matter here).
//  3. The package arrives by network or as a file uploaded in the ERP; both go through the same importer with
//     channel RECOVERY and the revocation policy (ADMINISTRATIVE: before revocation imports; LOST/COMPROMISED: review).
import { createHash, createPrivateKey, createPublicKey, createDecipheriv, diffieHellman, generateKeyPairSync, hkdfSync } from 'node:crypto';
import { verifyB64 } from '@runly/local-identity/node';
import { CommerceError } from './pos-contracts.js';

export const RECOVERY_TOKEN_VERSION = 'runly.commerce-recovery/v1';
export const RECOVERY_PACKAGE_VERSION = 'runly.commerce-recovery-package/v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const TTL_MS = 72 * 3_600_000;
const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;
const fail = (code, message, status = 409) => { throw new CommerceError(code, message, status); };
const sha = (s) => createHash('sha256').update(s).digest('hex');

export const packageMessage = (p) => [RECOVERY_PACKAGE_VERSION, p.recoveryId, p.deviceId, sha(p.ciphertext), p.epk, p.nonce, p.createdAt].join('|');
export const recoveryKey = (recoveryId) => ({ salt: Buffer.from(recoveryId), info: Buffer.from(RECOVERY_TOKEN_VERSION) });

/** Decrypts a package with the recovery private key (pkcs8 b64). Throws on any tampering (GCM tag). */
export function openPackage(pkg, secretPkcs8) {
  const privateKey = createPrivateKey({ key: Buffer.from(secretPkcs8, 'base64'), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey({ key: Buffer.concat([X25519_SPKI, Buffer.from(pkg.epk, 'base64url')]), format: 'der', type: 'spki' });
  const { salt, info } = recoveryKey(pkg.recoveryId);
  const key = Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), salt, info, 32));
  const sealed = Buffer.from(pkg.ciphertext, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(pkg.nonce, 'base64url'));
  d.setAAD(Buffer.from(`${pkg.recoveryId}|${pkg.deviceId}`));
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return JSON.parse(Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]).toString('utf8'));
}

export function createPosCommerceRecoveryService({ prisma, devices, importer, now = () => Date.now() }) {
  async function authorize({ companyId, actorId, deviceId, reason }) {
    if (!UUID.test(deviceId ?? '')) fail('VALIDATION_ERROR', 'Dispositivo inválido.', 400);
    const why = String(reason ?? '').trim();
    if (why.length < 3) fail('VALIDATION_ERROR', 'Indica el motivo de la recuperación.', 400);
    const device = await prisma.offlineDevice.findFirst({ where: { id: deviceId, companyId } });
    if (!device) fail('NOT_FOUND', 'Dispositivo no encontrado.', 404);
    if (device.status !== 'REVOKED') fail('INVALID_TRANSITION', 'Solo se recupera un dispositivo revocado; uno activo sincroniza normalmente.');
    const { publicKey, privateKey } = generateKeyPairSync('x25519');
    const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(X25519_SPKI.length).toString('base64url');
    const expiresAt = new Date(now() + TTL_MS);
    const row = await prisma.posCommerceRecovery.create({ data: { companyId, deviceId, reason: why.slice(0, 500), recoveryPublicKey: raw,
      recoverySecret: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), authorizedBy: actorId, expiresAt } });
    const token = await devices.signToken({ v: RECOVERY_TOKEN_VERSION, recoveryId: row.id, deviceId, companyId, recoveryKey: raw, iat: now(), exp: expiresAt.getTime() });
    return { recoveryId: row.id, deviceId, expiresAt, token, revocationKind: device.revocationKind ?? 'ADMINISTRATIVE' };
  }

  async function list({ companyId, deviceId }) {
    const rows = await prisma.posCommerceRecovery.findMany({ where: { companyId, ...(deviceId ? { deviceId } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map(({ recoverySecret: _s, ...r }) => r);
  }

  async function cancel({ companyId, recoveryId }) {
    const done = await prisma.posCommerceRecovery.updateMany({ where: { id: recoveryId, companyId, status: 'AUTHORIZED' }, data: { status: 'CANCELLED', recoverySecret: '', updatedAt: new Date(now()) } });
    if (!done.count) fail('INVALID_TRANSITION', 'La recuperación no está pendiente.');
    return { cancelled: true };
  }

  /** Same path for network and file delivery. `expectDeviceId` is set when the device itself authenticated. */
  async function receive({ companyId, pkg, expectDeviceId = null, recoveryId = null }) {
    if (!pkg || pkg.v !== RECOVERY_PACKAGE_VERSION || !UUID.test(pkg.recoveryId ?? '') || !UUID.test(pkg.deviceId ?? '')) fail('VALIDATION_ERROR', 'Paquete de recuperación inválido.', 400);
    if (recoveryId && pkg.recoveryId !== recoveryId) fail('VALIDATION_ERROR', 'El paquete es de otra recuperación.', 400);
    if (expectDeviceId && pkg.deviceId !== expectDeviceId) fail('VALIDATION_ERROR', 'El paquete es de otro dispositivo.', 400);
    if (typeof pkg.ciphertext !== 'string' || pkg.ciphertext.length > MAX_PACKAGE_BYTES * 1.4) fail('VALIDATION_ERROR', 'Paquete demasiado grande.', 413);
    const rec = await prisma.posCommerceRecovery.findFirst({ where: { id: pkg.recoveryId, companyId } });
    if (!rec || rec.deviceId !== pkg.deviceId) fail('NOT_FOUND', 'Recuperación no encontrada.', 404);
    const packageHash = sha(JSON.stringify([pkg.recoveryId, pkg.deviceId, pkg.ciphertext, pkg.epk, pkg.nonce, pkg.createdAt]));
    // A lost reply: the SAME package may be delivered again and gets the same answers (the importer is idempotent).
    const replay = rec.status === 'IMPORTED' && rec.packageHash === packageHash;
    if (rec.status === 'IMPORTED' && !replay) fail('RECOVERY_USED', 'Esta autorización ya se usó con otro paquete; autoriza una nueva recuperación.');
    if (rec.status === 'CANCELLED' || !rec.recoverySecret) fail('INVALID_TRANSITION', 'La recuperación fue cancelada.');
    if (!replay && rec.expiresAt.getTime() < now()) fail('RECOVERY_EXPIRED', 'La autorización de recuperación venció.');
    const device = await prisma.offlineDevice.findFirst({ where: { id: rec.deviceId, companyId } });
    if (!device) fail('NOT_FOUND', 'Dispositivo no encontrado.', 404);
    // Possession of the device key, not the (revoked) grant: the package was produced by that terminal.
    if (!(await verifyB64(device.publicKey, packageMessage(pkg), String(pkg.sig ?? '')))) fail('BAD_SIGNATURE', 'La firma del paquete no corresponde al dispositivo.', 400);
    let plain;
    try { plain = openPackage(pkg, rec.recoverySecret); } catch { fail('BAD_PACKAGE', 'No se pudo descifrar el paquete (alterado o para otra autorización).', 400); }
    if (plain?.recoveryId !== rec.id || plain?.deviceId !== device.id || !Array.isArray(plain.ops)) fail('BAD_PACKAGE', 'El contenido no corresponde a esta recuperación.', 400);
    const acks = [];
    for (let i = 0; i < plain.ops.length; i += 200) acks.push(...await importer.ingest(device, plain.ops.slice(i, i + 200), { channel: 'RECOVERY', recoveryId: rec.id }));
    const summary = { ops: plain.ops.length, declaredPending: plain.pendingCount ?? null, lastSeq: plain.lastSeq ?? null, byState: {} };
    for (const a of acks) summary.byState[a.state] = (summary.byState[a.state] ?? 0) + 1;
    // One authorization, one package: any other package needs a new authorization (and a new key pair).
    if (!replay) await prisma.posCommerceRecovery.update({ where: { id: rec.id }, data: { status: 'IMPORTED', packageHash, receivedOps: plain.ops.length, summary, updatedAt: new Date(now()) } });
    return { recoveryId: rec.id, replayed: replay, summary, acks };
  }

  return { authorize, list, cancel, receive };
}
