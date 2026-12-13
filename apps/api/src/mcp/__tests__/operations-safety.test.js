import test from 'node:test';
import assert from 'node:assert/strict';
import { createDomainRuntime } from '../domain-runtime.js';
import { createMcpState, nonce } from '../state.js';
import { createRecordSets } from '../record-sets.js';
import { defineOperation, createOperationContract } from '../operation-contract.js';
import { prepareFromDocuments } from '../document-proposals.js';
import { evidenceQuality } from '../../services/intelligence/evidence-quality.js';

// Fault injection doubles: independent domain commits survive rollback of MCP
// state. A separate PostgreSQL test verifies the real advisory lock/claim race.
export async function safetyFixture({ beforeEffect = false, lostDomainResponse = false, receiptFailure = false, partial = false, revokeAfterEffect = false } = {}) {
  const companyId = '00000000-0000-4000-8000-000000000001', uid = '00000000-0000-4000-8000-000000000002';
  const rows = [], controls = { allowed: true, revoked: false, revision: 1, effects: 0, executions: 0, failReceipt: receiptFailure };
  let tail = Promise.resolve(), domainReceipt = null;
  const role = { key: 'test', permissions: [{ permission: { key: 'core.access' } }] };
  const db = {
    $queryRaw: async () => [],
    $transaction: async fn => {
      const previous = tail; let release; tail = new Promise(r => { release = r; }); await previous;
      const backup = structuredClone(rows);
      try { return await fn(db); } catch (e) { rows.splice(0, rows.length, ...backup); throw e; } finally { release(); }
    },
    mcpState: {
      create: async ({ data }) => { assert.ok(!rows.some(r => r.key === data.key)); const row = { ...structuredClone(data), id: nonce() }; rows.push(row); return row; },
      findUnique: async ({ where }) => rows.find(r => r.key === where.key),
      update: async ({ where, data }) => { const row = rows.find(r => r.id === where.id); if (row.kind === 'operation' && controls.failReceipt) { controls.failReceipt = false; throw new Error('lost receipt connection'); } return Object.assign(row, structuredClone(data)); },
      count: async ({ where }) => rows.filter(r => r.kind === where.kind && r.payload[where.payload.path[0]] === where.payload.equals).length,
      deleteMany: async () => ({}), delete: async ({ where }) => rows.splice(rows.findIndex(r => r.id === where.id), 1)[0],
    },
    userProfile: { findUnique: async () => ({ id: uid, authUserId: uid, enabled: true }) },
    membership: { findMany: async () => controls.allowed ? [{ companyId, role }] : [] },
    userPermissionGrant: { findMany: async () => [] }, companyModule: { findMany: async () => [] },
    runlyModule: { findMany: async () => [{ id: 'core', key: 'runly.core', manifest: { acl: { module: 'core.access' } } }] },
  };
  const definition = {
    key: 'test', permission: 'core.access', parameters: { type: 'object', properties: {} },
    prepare: async () => ({ input: { ids: ['one', 'two'] }, versions: controls.revision, preview: { title: 'Test', fields: [] } }),
    execute: async () => { controls.executions++; if (beforeEffect) throw new Error('before effect'); controls.effects += partial ? 1 : 2; domainReceipt = { total: 2, succeeded: partial ? 1 : 2, failed: partial ? 1 : 0 }; if (revokeAfterEffect) rows.find(r => r.kind === 'grant').payload.revoked = true; if (lostDomainResponse) throw new Error('connection lost after domain commit'); return domainReceipt; },
  };
  const adapter = { execution: 'durable-dispatch', sensitive: true, queries: [], actions: [definition], authorizeRecovery: async () => { assert.ok(controls.allowed); }, recover: async () => domainReceipt };
  const config = { resource: 'https://pilot.example/mcp', web: 'https://pilot.example' };
  const auth = { authUserId: uid, grantId: nonce(), scopes: ['core:write'], companyIds: [companyId], resource: config.resource };
  const store = createMcpState(db); await store.put('grant', auth.grantId, { ...auth, revoked: false }, 3600);
  const runtime = createDomainRuntime({ prisma: db, config, registry: { create: () => adapter } });
  const proposal = await runtime.run('core', 'prepare', { companyId, request: { operation: 'test', input: {} } }, auth);
  return { runtime, db, rows, controls, auth, uid, companyId, proposal, approve: () => runtime.approve(uid, proposal.proposalId, true, true), commit: () => runtime.run('core', 'commit', { companyId, proposalId: proposal.proposalId }, auth) };
}

for (const scenario of [{}, { lostDomainResponse: true }, { receiptFailure: true }, { partial: true }]) test(`durable dispatch: concurrent commits, lost responses and receipts ${JSON.stringify(scenario)}`, async () => {
  const f = await safetyFixture(scenario); await f.approve();
  await Promise.all([f.commit(), f.commit()]);
  const result = await f.commit();
  assert.equal(f.controls.executions, 1); assert.equal(f.controls.effects, scenario.partial ? 1 : 2);
  assert.equal(result.result.succeeded, scenario.partial ? 1 : 2);
  assert.equal(result.result.operationId, f.proposal.proposalId);
  assert.deepEqual(await f.commit(), result);
});

test('failure before effect stays uncertain and never silently redispatches', async () => {
  const f = await safetyFixture({ beforeEffect: true }); await f.approve();
  const first = await f.commit(); assert.equal(first.result.state, 'reconciliation_required');
  assert.equal((await f.commit()).result.operationId, first.result.operationId);
  assert.equal(f.controls.executions, 1); assert.equal(f.controls.effects, 0);
});

test('approval, expiry, stale revision, changed membership, scope and revoked grant prevent effects', async () => {
  for (const change of ['approval', 'expiry', 'revision', 'membership', 'scope', 'revoked']) {
    const f = await safetyFixture();
    if (change !== 'approval') await f.approve();
    if (change === 'expiry') f.rows.find(r => r.kind === 'proposal').expiresAt = new Date(0);
    if (change === 'revision') f.controls.revision++;
    if (change === 'membership') f.controls.allowed = false;
    if (change === 'scope') f.auth.scopes = [];
    if (change === 'revoked') f.rows.find(r => r.kind === 'grant').payload.revoked = true;
    await assert.rejects(f.commit(), undefined, change); assert.equal(f.controls.effects, 0, change);
  }
});

test('completed receipt remains company/grant/identity isolated and revalidates revoked access', async () => {
  const f = await safetyFixture(); await f.approve(); await f.commit();
  f.auth.grantId = nonce(); await assert.rejects(f.commit(), /Operación no disponible/);
  f.auth.grantId = f.rows.find(r => r.kind === 'operation').payload.grantId;
  f.controls.allowed = false; await assert.rejects(f.commit()); assert.equal(f.controls.executions, 1);
});

test('revocation during independent effect retains receipt but does not deliver revoked data', async () => {
  const f = await safetyFixture({ revokeAfterEffect: true }); await f.approve();
  const result = await f.commit();
  assert.equal(result.result.state, 'reconciliation_required');
  assert.equal(f.rows.find(r => r.kind === 'operation').payload.state, 'completed');
  await assert.rejects(f.commit(), /revocada/);
  assert.equal(f.controls.executions, 1);
});

test('snapshot selects exactly captured records, checks revisions, TTL and ownership; dynamic cannot write', async () => {
  const f = await safetyFixture(), sets = createRecordSets(f.db), scope = { ownerId: f.uid, grantId: f.auth.grantId, companyId: f.companyId };
  const records = { one: { id: 'one', group: 'old' }, two: { id: 'two', group: 'old' } }, read = async id => { assert.ok(records[id]); return records[id]; };
  const snapshot = await sets.create(scope, { moduleKey: 'custom.test', entity: 'item', ids: ['one'] }, read);
  records.three = { id: 'three', group: 'old' };
  assert.deepEqual((await sets.read(scope, snapshot.selectionId, read, { forWrite: true })).records.map(r => r.id), ['one']);
  await assert.rejects(sets.read({ ...scope, grantId: nonce() }, snapshot.selectionId, read));
  records.one.group = 'new'; await assert.rejects(sets.read(scope, snapshot.selectionId, read), /registro cambió/);
  const dynamic = await sets.create(scope, { moduleKey: 'custom.test', entity: 'item', ids: ['two'], origin: 'dynamic' }, read);
  await assert.rejects(sets.read(scope, dynamic.selectionId, read, { forWrite: true }), /Materializa/);
  f.rows.find(r => r.payload.kind === 'record-set').expiresAt = new Date(0);
  await assert.rejects(sets.read(scope, snapshot.selectionId, read));
});

test('typed operation contracts reject unrestricted writes and untrusted document confirmation', async () => {
  assert.throws(() => defineOperation({ key: 'sql', kind: 'update', permission: 'x', scope: 'x' }), /garantía/);
  const operation = defineOperation({ key: 'update', kind: 'update', permission: 'x', scope: 'x:write', fields: { serial: { type: 'text', required: true }, active: { type: 'boolean' } }, effects: ['Update through the domain service'], guarantee: 'durable-dispatch', prepare: async input => ({ input }), execute: async () => ({}) });
  const contract = createOperationContract(); contract.register('custom.test', operation);
  const context = { can: key => key === 'x', mcpScopes: ['x:write'] };
  assert.equal((await contract.resolve('custom.test', 'update', context)).approvalPolicy, 'web-session-explicit');
  await assert.rejects(contract.resolve('custom.test', 'update', { ...context, mcpScopes: [] }));
  assert.equal(operation.inputSchema.safeParse({ serial: '001', extra: 'sql' }).success, false);
  const proposed = await prepareFromDocuments({ operation, context, sourceIds: ['s'], resolveSource: async () => ({ state: 'done', revision: 1, sha256: 'synthetic' }), cells: [{ field: 'serial', sourceId: 's', value: '000001', origin: 'confirmed', matchType: 'approximate' }] });
  assert.equal(proposed.executable, false); assert.equal(proposed.prepared.input.serial, '000001'); assert.equal(proposed.provenance[0].origin, 'inferred');
  assert.equal(proposed.approvalPolicy, 'web-session-explicit');
});

test('OCR, candidates, corroboration, incomplete coverage and absence stay distinct', () => {
  const literal = { source: 'ocr', matchType: 'exact', sha256: 'a'.repeat(64) };
  assert.equal(evidenceQuality([literal]).state, 'ocr_literal');
  assert.equal(evidenceQuality([literal, literal]).state, 'ocr_literal');
  assert.equal(evidenceQuality([literal, { ...literal, sha256: 'b'.repeat(64) }]).state, 'corroborated_sources');
  assert.equal(evidenceQuality([{ ...literal, sha256: 'not-a-hash' }, literal]).state, 'ocr_literal');
  assert.equal(evidenceQuality([{ ...literal, matchType: 'normalized_exact' }]).normalizationApplied, true);
  assert.equal(evidenceQuality([{ ...literal, matchType: 'approximate' }]).state, 'candidate_requires_confirmation');
  assert.equal(evidenceQuality([]).state, 'insufficient_evidence');
  assert.equal(evidenceQuality([], { exhaustive: true }).state, 'no_match_in_processed_sources');
  assert.equal(evidenceQuality([literal]).physicalVerification, false);
});
