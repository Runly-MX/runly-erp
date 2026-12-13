import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createDurableExecution } from '../durable-execution.js';
import { nonce } from '../state.js';
import { fingerprint } from '../domain-runtime.js';
import { solicitudes } from '../../../../../packages/module-compiler/src/__tests__/fixtures/acciones-demo.js';
import { mount, A } from '../../../../../packages/module-compiler/src/__tests__/fixtures/pg-harness.js';

const url = process.env.RUNLY_OPERATIONS_TEST_DATABASE_URL;
test('PostgreSQL: concurrent durable claims + actual compiled domain routes + receipt loss/stale claim', { skip: !url, timeout: 60000 }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1'); assert.equal(target.pathname, '/runly_operations_test');
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  let mounted;
  t.after(async () => { try { if (mounted) await mounted.cleanup(); } finally { await prisma.$disconnect(); await pool.end(); } });
  await pool.query('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN');
  await pool.query(await readFile(new URL('../../../../../prisma/migrations/20261016120000_runly_mcp/migration.sql', import.meta.url), 'utf8'));
  await pool.query('CREATE TABLE operation_audit(id uuid PRIMARY KEY DEFAULT uuidv7(), data jsonb NOT NULL, created_at timestamptz DEFAULT now())');
  const auditBackend = db => ({
    create: async ({ data }) => { const r = (await db.query('INSERT INTO operation_audit(data) VALUES($1) RETURNING id,created_at', [data])).rows[0]; return { ...data, id: r.id, createdAt: r.created_at }; },
    update: async ({ where, data }) => { const r = (await db.query('UPDATE operation_audit SET data=data||$2::jsonb WHERE id=$1 RETURNING *', [where.id, data])).rows[0]; return { ...r.data, id: r.id, createdAt: r.created_at }; },
    findFirst: async ({ where }) => { const r = (await db.query("SELECT * FROM operation_audit WHERE data->>'moduleKey'=$1 AND data->>'companyId'=$2 AND data->>'entityType'=$3 AND data->'metadata'->>'scope'=$4 ORDER BY created_at DESC LIMIT 1", [where.moduleKey, where.companyId, where.entityType, where.metadata.equals])).rows[0]; return r ? { ...r.data, id: r.id, createdAt: r.created_at } : null; },
  });
  mounted = await mount(pool, solicitudes(), { auditBackend });
  const api = await mounted.client('solicitud', A), durable = createDurableExecution({ prisma });
  const binding = { authUserId: 'synthetic', grantId: 'test', companyId: A, moduleKey: 'runly.core', scope: 'core:write' };
  const id = nonce(), proposal = { operation: 'module_action_run', prepared: { input: {} }, fingerprint: 'synthetic' };
  const claims = await Promise.all(Array.from({ length: 8 }, () => durable.reserve(id, binding, async () => proposal)));
  assert.equal(claims.filter(c => c.dispatch).length, 1, 'real PostgreSQL lock admits one dispatch');
  const key = `p0-${nonce()}`;
  const created = await api('POST', '/actions/nueva_rapida', { ids: [], params: { folio: 'P0-RECEIPT-LOSS' }, idempotencyKey: key });
  assert.equal(created.body.data.succeeded, 1);
  // Simulate loss after independent service commit but before MCP receipt. Only
  // read the domain's durable receipt; the repeated MCP claim cannot execute.
  const retry = await durable.reserve(id, binding, async () => { throw new Error('must not revalidate mutated records for replay'); });
  assert.equal(retry.dispatch, false);
  const receipt = (await pool.query("SELECT data FROM operation_audit WHERE data->'metadata'->>'idempotencyKey'=$1", [key])).rows[0].data;
  assert.equal(receipt.metadata.status, 'done');
  const final = await durable.finish(id, binding, { operation: 'module_action_run', result: receipt.after });
  assert.equal(final.result.succeeded, 1);
  assert.deepEqual(await durable.finish(id, binding, { wrong: true }), final, 'receipt is immutable');
  const replay = await api('POST', '/actions/nueva_rapida', { ids: [], params: { folio: 'P0-RECEIPT-LOSS' }, idempotencyKey: key });
  assert.equal(replay.body.data.replayed, true);
  const listed = await api('GET', '?limit=100');
  assert.equal(listed.body.data.filter(r => r.folio === 'P0-RECEIPT-LOSS').length, 1);
  // Simulate a domain receipt lost after effect by retaining a stale running
  // claim. The old five-minute lease must never authorize a second execution.
  await pool.query("UPDATE operation_audit SET data=jsonb_set(data,'{metadata,status}','\"running\"'::jsonb),created_at=now()-interval '10 minutes' WHERE data->'metadata'->>'idempotencyKey'=$1", [key]);
  const ambiguous = await api('POST', '/actions/nueva_rapida', { ids: [], params: { folio: 'P0-RECEIPT-LOSS' }, idempotencyKey: key });
  assert.equal(ambiguous.status, 409); assert.equal(ambiguous.body.code, 'ACTION_RECONCILIATION_REQUIRED');
  assert.equal((await api('GET', '?limit=100')).body.data.length, listed.body.data.length);
  const record = (await api('POST', '', { folio: 'P0-REVISION', estado: 'pendiente', cantidad: 1, precio: 1 })).body.data;
  const captured = (await api('GET', `/${record.id}`)).body.data;
  const gated = await mounted.client('solicitud', A, undefined, undefined, { mcpExecution: { operationId: id, recordFingerprints: { [record.id]: fingerprint(captured) } } });
  assert.equal((await api('PATCH', `/${record.id}`, { solicitante: 'Changed after approval' })).status, 200);
  const stale = await gated('POST', '/actions/aprobar', { ids: [record.id], idempotencyKey: `p0-${nonce()}` });
  assert.equal(stale.body.data.succeeded, 0);
  assert.equal(stale.body.data.results[0].code, 'RECORD_CHANGED');
  assert.equal((await api('GET', `/${record.id}`)).body.data.estado, 'pendiente', 'locked service record changed after approval: no effect');
  const fresh = (await api('GET', `/${record.id}`)).body.data;
  const reviewed = await mounted.client('solicitud', A, undefined, undefined, { mcpExecution: { operationId: nonce(), recordFingerprints: { [record.id]: fingerprint(fresh) } } });
  const applied = await reviewed('POST', '/actions/aprobar', { ids: [record.id], idempotencyKey: `p0-${nonce()}` });
  assert.equal(applied.body.data.succeeded, 1, 'same canonical record fingerprint permits reviewed domain effect');
});
