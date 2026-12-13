// Bounded, durable core state. Uses the existing PostgreSQL mcp_state table, with separate kinds and locks.
// Only IDs/revisions and a validated header live here; no arbitrary tool JSON or business record copies.
import { createHash, randomBytes } from 'node:crypto';

export const SET_KIND = 'mirai-result-set';
const ITEMS_KIND = 'mirai-result-items';
const CHUNK = 500;
export const MAX_ITEMS = 20000;
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class ResultSetError extends Error {
  constructor(message = 'Resultado no disponible o caducado.', status = 404, code = 'result_unavailable') {
    super(message); this.status = status; this.code = code;
  }
}
export const unavailable = () => { throw new ResultSetError(); };
const keyOf = id => digest(['mirai-result-set', id]);

export function createResultSetStore(prisma, { ttlSeconds = 86400, now = () => new Date() } = {}) {
  const ttl = Math.min(7 * 86400, Math.max(60, Number(ttlSeconds) || 86400));
  async function cleanup(db = prisma) {
    return db.mcpState.deleteMany({ where: { kind: { in: [SET_KIND, ITEMS_KIND] }, expiresAt: { lte: now() } } });
  }
  async function put(context, header, items) {
    if (items.length > MAX_ITEMS || Buffer.byteLength(JSON.stringify(header)) > 32768
      || items.some(r => typeof r.id !== 'string' || r.id.length > 128 || !/^[a-f0-9]{64}$/.test(r.revision))) throw new ResultSetError('El resultado excede el límite permitido.', 413, 'result_limit');
    const resultSetId = randomBytes(32).toString('base64url'), key = keyOf(resultSetId);
    const createdAt = now(), expiresAt = new Date(createdAt.getTime() + ttl * 1000);
    const value = { ...header, schemaVersion: 1, resultSetId, companyId: context.companyId, ownerId: context.actorProfileId,
      conversationId: context.conversationId ?? null, createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString(),
      version: 1, status: 'active', availableCount: items.length, returnedCount: 0 };
    await prisma.$transaction(async db => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mirai-results-company:${context.companyId}`},0))::text`;
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mirai-results-owner:${context.actorProfileId}`},0))::text`;
      await cleanup(db);
      const where = { kind: SET_KIND, payload: { path: ['ownerId'], equals: context.actorProfileId } };
      if (await db.mcpState.count({ where }) >= 32) throw new ResultSetError('Libera resultados anteriores antes de continuar.', 429, 'result_quota');
      if(await db.mcpState.count({where:{kind:SET_KIND,payload:{path:['companyId'],equals:context.companyId}}})>=128)throw new ResultSetError('Cuota de resultados de la empresa alcanzada.',429,'result_quota');
      // 32 sets x 20k IDs maximum, chunk JSON <= 128 KiB. Quota enforced across conversations/companies per owner.
      await db.mcpState.create({ data: { key, kind: SET_KIND, payload: value, expiresAt } });
      for (let i = 0; i < items.length; i += CHUNK) await db.mcpState.create({ data: {
        key: `${key}:${i / CHUNK}`, kind: ITEMS_KIND,
        payload: { parent: key, companyId: context.companyId, ownerId: context.actorProfileId, items: items.slice(i, i + CHUNK) }, expiresAt,
      } });
    });
    return value;
  }
  async function get(context, id, { unbound = false, allowInactive = false, allowExpired = false } = {}) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(id ?? '')) unavailable();
    const row = await prisma.mcpState.findUnique({ where: { key: keyOf(id) } });
    const h = row?.payload;
    if (!h || row.kind !== SET_KIND
      || h.companyId !== context.companyId || h.ownerId !== context.actorProfileId
      || h.conversationId !== (context.conversationId ?? null) || !unbound && !h.conversationId) unavailable();
    if(!allowInactive&&h.status!=='active')throw new ResultSetError('El resultado fue invalidado.',409,'result_invalidated');
    if(!allowExpired&&!allowInactive&&row.expiresAt<=now())throw new ResultSetError('El resultado expiró. Actualiza la consulta.',410,'result_expired');
    return h;
  }
  async function items(id) {
    const rows = await prisma.mcpState.findMany({ where: { kind: ITEMS_KIND, payload: { path: ['parent'], equals: keyOf(id) } }, take: Math.ceil(MAX_ITEMS / CHUNK) });
    return rows.sort((a,b) => Number(a.key.split(':').at(-1)) - Number(b.key.split(':').at(-1))).flatMap(r => r.payload.items);
  }
  async function remove(context, id) {
    await get(context, id,{allowInactive:true});
    return prisma.mcpState.deleteMany({ where: { OR: [{ key: keyOf(id) }, { kind: ITEMS_KIND, payload: { path: ['parent'], equals: keyOf(id) } }] } });
  }
  async function invalidate(context, id) {
    await get(context, id);
    const row = await prisma.mcpState.findUnique({where:{key:keyOf(id)}});
    await prisma.mcpState.update({where:{key:keyOf(id)},data:{payload:{...row.payload,status:'invalidated'}}});
  }
  // Internal only, after the conversation is committed. Public callers cannot adopt an unbound result.
  async function bind(context, id, conversationId) {
    const h = await get({...context,conversationId:null},id,{unbound:true});
    await prisma.mcpState.update({where:{key:keyOf(id)},data:{payload:{...h,conversationId}}});
  }
  async function removeConversation(context) {
    const rows=await prisma.mcpState.findMany({where:{kind:SET_KIND,AND:[{payload:{path:['companyId'],equals:context.companyId}},
      {payload:{path:['ownerId'],equals:context.actorProfileId}},{payload:{path:['conversationId'],equals:context.conversationId}}]},take:32});
    for(const row of rows)await remove(context,row.payload.resultSetId);
  }
  async function list(context){return prisma.mcpState.findMany({where:{kind:SET_KIND,AND:[{payload:{path:['companyId'],equals:context.companyId}},
    {payload:{path:['ownerId'],equals:context.actorProfileId}},{payload:{path:['conversationId'],equals:context.conversationId}}]},orderBy:{createdAt:'desc'},take:32});}
  return { put, get, items, remove, invalidate, bind, cleanup, removeConversation, list };
}
