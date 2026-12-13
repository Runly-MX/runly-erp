import { createHash, randomBytes } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('hex');
const unavailable = () => { throw Object.assign(new Error('Resultado no disponible o caducado.'), { status: 404, code: 'not_found' }); };
export function createIntelligenceStore(prisma) {
  async function put(context, data, seconds = 2700) {
    if (Buffer.byteLength(JSON.stringify(data)) > 4 * 1024 * 1024) throw Object.assign(new Error('Resultado excesivo. Reduce termsLimit o expectedLimit y continúa con el siguiente offset.'), { status: 413, code: 'result_limit' });
    const key = randomBytes(32).toString('base64url');
    await prisma.$transaction(async db => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`intelligence:${context.companyId}`},0))::text`;
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`intelligence-owner:${context.ownerId}`},0))::text`;
      await db.mcpState.deleteMany({ where: { kind: 'intelligence', expiresAt: { lte: new Date() } } });
      const total = await db.mcpState.count({ where: { kind: 'intelligence', payload: { path: ['companyId'], equals: context.companyId } } });
      const mine = await db.mcpState.count({ where: { kind: 'intelligence', payload: { path: ['ownerId'], equals: context.ownerId } } });
      if (total >= 128 || mine >= 16) throw Object.assign(new Error('Cuota temporal alcanzada. Libera resultados anteriores.'), { status: 429 });
      await db.mcpState.create({ data: { key: hash(key), kind: 'intelligence', payload: JSON.parse(JSON.stringify({ ...data, ...context })), expiresAt: new Date(Date.now() + seconds * 1000) } });
    });
    return key;
  }
  async function get(context, key) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) unavailable();
    const row = await prisma.mcpState.findUnique({ where: { key: hash(key) } });
    if (!row || row.kind !== 'intelligence' || row.expiresAt <= new Date()
      || ['ownerId', 'companyId', 'grantId'].some(k => context[k] !== row.payload[k])) unavailable();
    return row;
  }
  async function remove(context, key) { const row = await get(context, key); await prisma.mcpState.delete({ where: { id: row.id } }); }
  return { put, get, remove };
}
