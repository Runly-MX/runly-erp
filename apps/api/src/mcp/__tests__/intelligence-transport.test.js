import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { handleMcpRequest } from '../server.js';
import { createMcpCapabilities } from '../capability-facade.js';
import { createMcpState, nonce } from '../state.js';

// Lightweight transport/authorization test double. It is deliberately separate
// from intelligence.postgres.test.js and never certifies a database or OCR.
test('MCP HTTP SDK: original lists, deterministic reconciliation, retained pages and live grants', async t => {
  const companyId = '00000000-0000-4000-8000-000000000001', uid = '00000000-0000-4000-8000-000000000002';
  let enabled = true;
  const rows = [], keys = ['files.access', 'files.assets.read', 'files.assets.update'];
  const role = { key: 'test.role', permissions: keys.map(key => ({ permission: { key } })) };
  const db = {
    $transaction: async fn => fn(db), $queryRaw: async () => [],
    mcpState: {
      create: async ({ data }) => { const row = { ...data, id: `state-${rows.length}`, createdAt: new Date() }; rows.push(row); return row; },
      findUnique: async ({ where }) => rows.find(r => r.key === where.key),
      count: async ({ where }) => rows.filter(r => r.kind === where.kind && r.payload[where.payload.path[0]] === where.payload.equals).length,
      deleteMany: async ({ where }) => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === where.kind && rows[i].expiresAt <= where.expiresAt.lte) rows.splice(i, 1); },
      delete: async ({ where }) => rows.splice(rows.findIndex(r => r.id === where.id), 1)[0],
    },
    userProfile: { findUnique: async () => ({ id: uid, authUserId: uid, enabled: true }) },
    membership: { findMany: async () => enabled ? [{ companyId, role, company: { id: companyId, enabled: true } }] : [] },
    userPermissionGrant: { findMany: async () => [] }, companyModule: { findMany: async () => [] },
    runlyModule: { findMany: async () => [{ id: 'files', key: 'runly.files', manifest: { acl: { module: 'files.access' } } }] },
    auditLog: { create: async () => ({}) },
  };
  let capabilities;
  const auth = { authUserId: uid, grantId: nonce(), companyIds: [companyId], scopes: ['runly:read', 'files:read', 'files:write'] };
  const http = serve({ fetch: req => handleMcpRequest(req, { auth, capabilities, correlationId: 'synthetic-test' }), hostname: '127.0.0.1', port: 0 });
  await once(http, 'listening');
  t.after(() => new Promise(resolve => http.close(resolve)));
  const config = { resource: `http://127.0.0.1:${http.address().port}/mcp`, web: 'https://erp.example.test' };
  await createMcpState(db).put('grant', auth.grantId, { ...auth, resource: config.resource, revoked: false }, 3600);
  capabilities = createMcpCapabilities({ prisma: db, config, downloadFile: async () => ({ buffer: Buffer.from('serial,amount\n00123,001.20\n00045,0.00') }) });
  const client = new Client({ name: 'foundation-smoke', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(config.resource)));
  t.after(() => client.close());
  const call = async (mode, operation, input) => {
    const response = await client.callTool({ name: `runly_intelligence_${mode}`, arguments: { companyId, request: { operation, input } } });
    if (response.isError) return { error: JSON.parse(response.content[0].text) };
    return response.structuredContent.data.result;
  };
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some(t => t.name === 'runly_intelligence_run'));
  assert.ok(tools.some(t => t.name === 'runly_files_import_prepare'));
  assert.deepEqual(tools.find(t => t.name === 'runly_intelligence_run')._meta['openai/fileParams'], ['files']);
  const analyzed = await client.callTool({ name: 'runly_intelligence_run', arguments: { companyId, files: [{ download_url: 'https://files.example.test/source', file_id: 'fixture-csv', file_name: 'source.csv', mime_type: 'text/csv' }], request: { operation: 'sources_analyze', input: {} } } });
  assert.equal(analyzed.isError, undefined, JSON.stringify(analyzed));
  const source = analyzed.structuredContent.data.result.sources[0];
  assert.equal(source.state, 'done'); assert.match(source.sha256, /^[a-f0-9]{64}$/);
  const extracted = await call('run', 'source_extract', { sourceId: source.sourceId, fields: [{ field: 'serial', column: 'serial' }, { field: 'amount', column: 'amount' }] });
  assert.equal(extracted.totalRows, 2);
  const extractedRows = await call('query', 'source_read', { sourceId: extracted.sourceId });
  assert.equal(extractedRows.rows[0].values.serial, '00123'); assert.equal(extractedRows.rows[0].rawValues.amount, '001.20');
  const expected = await call('run', 'source_rows', { rows: [{ serial: '00123', amount: '001.20' }, { serial: '00045' }] });
  const observed = await call('run', 'source_rows', { rows: [{ serial: '00123', amount: '001.20' }] });
  const job = await call('run', 'reconcile_start', { expectedSourceId: expected.sourceId, observedSourceId: observed.sourceId, keys: [{ expected: 'serial', observed: 'serial' }] });
  assert.equal(job.summary.exact, 1, JSON.stringify(job)); assert.equal(job.summary.missing, 1);
  const first = await call('query', 'result_read', { resultId: job.resultId, limit: 1 });
  assert.equal(first.items[0].values.serial, '00123'); assert.equal(first.nextOffset, 1);
  const second = await call('query', 'result_read', { resultId: job.resultId, offset: 1 });
  assert.equal(second.items[0].status, 'missing'); assert.equal(second.nextOffset, null);
  const summary = await call('query', 'result_read', { resultId: job.resultId, view: 'summary' });
  assert.equal(summary.items, undefined); assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 8192);
  const differences = await call('query', 'result_read', { resultId: job.resultId, view: 'differences' });
  assert.equal(differences.items.length, 1); assert.equal(differences.items[0].status, 'missing');
  const evidence = await call('query', 'result_read', { resultId: job.resultId, view: 'evidence' });
  assert.equal(Object.hasOwn(evidence.items[0], 'rawValues'), false); assert.deepEqual(evidence.items[0].references, []);
  const exported = await call('query', 'result_export', { resultId: job.resultId, format: 'csv' });
  assert.match(exported.content, /00123/);
  enabled = false;
  assert.equal((await call('query', 'result_status', { resultId: job.resultId })).error.code, 'membership_revoked');
  enabled = true;
  const grant = await createMcpState(db).get('grant', auth.grantId); grant.payload.revoked = true;
  assert.equal((await call('query', 'result_read', { resultId: job.resultId })).error.code, 'invalid_token');
});
