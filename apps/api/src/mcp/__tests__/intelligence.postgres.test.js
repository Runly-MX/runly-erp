import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createHash, createHmac } from 'node:crypto';
import pg from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpRouter } from '../router.js';
import { createMcpState, nonce } from '../state.js';
import { makeIntelligenceCorpus } from './intelligence-corpus.js';
import { createAuthMiddleware } from '../../services/auth-middleware.js';

const url = process.env.RUNLY_INTELLIGENCE_TEST_DATABASE_URL;
if (url && (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname) || new URL(url).pathname !== '/runly_mcp_test')) throw new Error('Only isolated loopback test DB allowed');

test('real PostgreSQL + MCP SDK: synthetic 165/300 acceptance, seeded OCR publications and live authorization', { skip: !url, timeout: 120000 }, async t => {
  const pool = new pg.Pool({ connectionString: url });
  let sqlQueries = 0;
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ level: 'query', emit: 'event' }] });
  db.$on('query', () => { sqlQueries++; });
  t.after(async () => { await db.$disconnect(); await pool.end(); });
  const root = new URL('../../../../../prisma/migrations/', import.meta.url);
  await pool.query('DROP TABLE IF EXISTS mcp_activity, mcp_rate, mcp_state');
  for (const name of ['20261016120000_runly_mcp', '20261030000000_mcp_rate_activity']) await pool.query(await readFile(new URL(`${name}/migration.sql`, root), 'utf8'));
  for (const name of (await readdir(root)).filter(n => /content_(intelligence|searchable|derivative|least|neural|media|temp|page|record)/.test(n)).sort()) {
    await pool.query(await readFile(new URL(`${name}/migration.sql`, root), 'utf8'));
  }
  const { rows: secured } = await pool.query("SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('mcp_state','mcp_rate','mcp_activity')");
  assert.equal(secured.length, 3); assert.ok(secured.every(r => r.relrowsecurity));
  const restricted = await pool.connect();
  try {
    await restricted.query('SET ROLE authenticated');
    await assert.rejects(restricted.query('SELECT * FROM public.mcp_state'), /permission denied/);
  } finally { await restricted.query('RESET ROLE'); restricted.release(); }
  const company = await db.company.create({ data: { name: 'Intelligence synthetic', slug: `intelligence-${nonce()}` } });
  const other = await db.company.create({ data: { name: 'Other synthetic', slug: `intelligence-${nonce()}` } });
  const [{ id: authUserId }] = await db.$queryRaw`SELECT uuidv7()::text AS id`;
  const profile = await db.userProfile.create({ data: { authUserId, email: 'intelligence@example.test', displayName: 'Synthetic tester' } });
  const role = await db.role.create({ data: { companyId: company.id, key: 'intelligence.test', name: 'Synthetic role' } });
  for (const key of ['files.access', 'files.assets.read', 'files.assets.update']) {
    const p = await db.permission.upsert({ where: { key }, update: {}, create: { key, name: key } });
    await db.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
  }
  const member = await db.membership.create({ data: { companyId: company.id, userId: profile.id, roleId: role.id } });
  await db.runlyModule.create({ data: { key: 'runly.files', name: 'Files', version: '1', manifest: { acl: { module: 'files.access' } } } });
  const objects = new Map([['invoice.csv', Buffer.from('serial,model\n00123,Demo\n00045,Demo')]]);
  const storage = { storage: { from: () => ({ download: async key => ({ data: new Blob([objects.get(key)]) }), remove: async () => ({ error: null }), upload: async () => ({ error: null }) }) } };
  const file = await db.fileAsset.create({ data: { bucket: 'test', objectKey: 'invoice.csv', originalName: 'invoice.csv', mimeType: 'text/csv', sizeBytes: objects.get('invoice.csv').length,
    entityId: company.id, entityType: 'AtlasFile', moduleKey: 'runly.files', uploadedById: profile.id, accessScope: 'RESTRICTED' } });
  let app;
  const http = serve({ fetch: r => app.fetch(r), hostname: '127.0.0.1', port: 0 });
  await once(http, 'listening'); t.after(() => new Promise(resolve => http.close(resolve)));
  const base = `http://127.0.0.1:${http.address().port}`, token = nonce(), grantId = nonce();
  const scopes = ['runly:read', 'files:read', 'files:write'];
  const state = createMcpState(db);
  await state.put('grant', grantId, { grantId, authUserId, resource: `${base}/mcp`, clientId: 'synthetic-client', scopes, companyIds: [company.id], revoked: false }, 3600);
  await state.put('access', token, { grantId, resource: `${base}/mcp`, scopes }, 3600);
  const secret = nonce();
  const authMiddleware = createAuthMiddleware({ supabaseAdmin: { auth: { getUser: async () => ({ error: { status: 401 } }) } }, cacheGet: () => null, cacheSet: () => {}, getJwtSecret: () => secret, warn: () => {} });
  const webToken = () => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: authUserId, aud: 'authenticated', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
    return `${header}.${payload}.${createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url')}`;
  };
  app = new Hono().route('/', createMcpRouter({ prisma: db, supabaseAdmin: storage, authMiddleware,
    env: { RUNLY_MCP_ENABLED: 'true', RUNLY_MCP_PUBLIC_URL: `${base}/mcp`, RUNLY_MCP_WEB_URL: base, RUNLY_MCP_APPROVAL_WAIT_SECONDS: '0' }, log: () => {} }));
  const client = new Client({ name: 'intelligence-acceptance', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  t.after(() => client.close());
  const metrics = { calls: 0, responseBytes: 0 };
  const call = async (mode, operation, input, companyId = company.id) => {
    try {
      metrics.calls++;
      const result = await client.callTool({ name: `runly_intelligence_${mode}`, arguments: { companyId, request: { operation, input } } });
      metrics.responseBytes += Buffer.byteLength(JSON.stringify(result));
      if (result.isError) return { error: JSON.parse(result.content[0].text) };
      return result.structuredContent.data.result;
    } catch (error) { if ([401, 403].includes(Number(error.code)) || /401|403|Unauthorized|Forbidden/.test(error.message)) return { error: { code: 'transport_denied' } }; throw error; }
  };
  assert.ok((await client.listTools()).tools.some(t => t.name === 'runly_files_import_prepare'));
  const intake = await call('run', 'sources_analyze', { fileIds: [file.id] });
  assert.equal(intake.sources[0].state, 'done', JSON.stringify(intake));
  assert.match(intake.sources[0].sha256, /^[a-f0-9]{64}$/);
  const sourceId = intake.sources[0].sourceId;
  const read = await call('query', 'source_read', { sourceId });
  assert.equal(read.tables[0].rows[0].values[0], '00123');
  assert.equal((await call('query', 'source_read', { sourceId }, other.id)).error.code, 'company_not_granted');
  await t.test('165 source rows, real folder navigation, 300 photo records and honest retained coverage', async () => {
    // Actual PDF/CSV/PNG bytes; publications below are seeded independently of
    // the worker. This certifies query/ACL/coverage SQL, never OCR accuracy.
    const corpus = await makeIntelligenceCorpus({ renderImages: true });
    let parentId = null;
    for (const name of ['T2', 'Recepción de equipo', 'STRATECH']) {
      const folder = await db.fileFolder.create({ data: { companyId: company.id, createdById: profile.id, name, parentId, scope: 'PRIVATE' } }); parentId = folder.id;
    }
    const resolved = await call('query', 'folder_resolve', { path: 'Mis carpetas/T2/Recepción de equipo/STRATECH' });
    assert.equal(resolved.folder.id, parentId);
    const inputs = [];
    for (const [name, bytes, mimeType] of [['synthetic.pdf', corpus.pdf, 'application/pdf'], ['synthetic.csv', corpus.csv, 'text/csv']]) {
      objects.set(name, bytes);
      inputs.push(await db.fileAsset.create({ data: { bucket: 'test', objectKey: name, originalName: name, mimeType, sizeBytes: bytes.length,
        entityId: company.id, entityType: 'AtlasFile', moduleKey: 'runly.files', uploadedById: profile.id, accessScope: 'RESTRICTED' } }));
    }
    const batch = await call('run', 'sources_analyze', { fileIds: inputs.map(f => f.id) });
    assert.ok(batch.sources.every(s => s.state === 'done'), JSON.stringify(batch));
    const fields = ['serial', 'model', 'inches'].map((field, column) => ({ field, column }));
    const expected = await call('run', 'source_extract', { sourceId: batch.sources[0].sourceId, mode: 'lines', delimiter: '|', skipLines: 1, fields, rules: { trim: true } });
    const observed = await call('run', 'source_extract', { sourceId: batch.sources[1].sourceId, fields: fields.map(f => ({ ...f, column: f.field })) });
    assert.equal(expected.totalRows, 165); assert.equal(observed.totalRows, 165);
    const keys = [{ expected: 'serial', observed: 'serial' }], properties = ['model', 'inches'].map(field => ({ expected: field, observed: field }));
    const compared = await call('run', 'reconcile_start', { expectedSourceId: expected.sourceId, observedSourceId: observed.sourceId, keys, properties });
    assert.equal(compared.summary.exact + compared.summary.normalized_exact, 165);
    assert.equal(compared.summary.discrepancy, 0);
    const photoData = corpus.photos.map(p => ({ bucket: 'test', objectKey: p.name, originalName: p.name, mimeType: 'image/png', sizeBytes: p.bytes.length,
      checksum: createHash('sha256').update(p.bytes).digest('hex'), folderId: parentId, entityId: company.id, entityType: 'AtlasFile', moduleKey: 'runly.files', uploadedById: profile.id, accessScope: 'RESTRICTED' }));
    await db.fileAsset.createMany({ data: photoData });
    for (const p of corpus.photos) objects.set(p.name, p.bytes);
    const photos = await db.fileAsset.findMany({ where: { folderId: parentId }, orderBy: { id: 'asc' } });
    const byName = new Map(corpus.photos.map(p => [p.name, p]));
    await pool.query(`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,published_at,completed_units,total_units)
      SELECT $1::uuid,id::uuid,1,name,state,CASE WHEN state='done' THEN now() END,CASE WHEN state='done' THEN 1 ELSE 0 END,1
      FROM jsonb_to_recordset($2::jsonb) AS r(id text,name text,state text)`, [company.id, JSON.stringify(photos.map(f => ({ id: f.id, name: f.objectKey, state: byName.get(f.originalName).state })))]);
    await pool.query(`INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,words,codes)
      SELECT j.id,1,'ocr','Imagen 1',r.text,lower(r.text),'[]'::jsonb,'[]'::jsonb FROM runly_content.job j
      JOIN jsonb_to_recordset($1::jsonb) AS r(id text,text text) ON j.file_id=r.id::uuid WHERE j.state='done'`,
    [JSON.stringify(photos.map(f => ({ id: f.id, text: byName.get(f.originalName).text })))]);
    let after, enumerated = 0;
    do { const page = await call('query', 'folder_items', { folderId: parentId, ...(after ? { after } : {}), limit: 50 });
      assert.equal(page.total, 300); enumerated += page.items.length; after = page.nextAfter;
    } while (after);
    assert.equal(enumerated, 300);
    const started = performance.now();
    const measured = { sql: sqlQueries, ...metrics };
    const search = await call('run', 'search_start', { scope: { folderId: parentId, evidenceClass: 'image' }, termsSourceId: observed.sourceId, approximate: true });
    assert.equal(search.coverage.authorizedFilesEnumerated, 300);
    assert.deepEqual(search.coverage.states, { done: 285, pending: 5, failed: 5, unsupported: 5 });
    assert.deepEqual(search.summary, { found: 150, possible_match: 5, no_match_in_processed_sources: 0, unverifiable: 10 });
    assert.equal(search.duplicateFiles.length, 20);
    const report = await call('run', 'reconcile_start', { expectedSourceId: expected.sourceId, observedSourceId: observed.sourceId, keys, properties,
      evidenceResultId: search.resultId, requiredEvidence: 'image', evidenceField: 'serial' });
    assert.ok(!report.error, JSON.stringify(report));
    assert.equal(report.summary.evidence.found, 150); assert.equal(report.summary.evidence.possible_match, 5); assert.equal(report.summary.evidence.unverifiable, 10);
    let offset = 0, reported = [];
    do { const page = await call('query', 'result_read', { resultId: report.resultId, offset, limit: 50 });
      reported.push(...page.items); offset = page.nextOffset;
    } while (offset !== null);
    assert.equal(reported.length, 165);
    assert.equal(reported.filter(r => r.values.inches === '55').length, 160);
    assert.equal(reported.filter(r => r.values.inches === '75').length, 5);
    assert.ok(reported.filter(r => r.evidenceStatus === 'found').every(r => r.evidence.every(e => e.mimeType === 'image/png' && e.link.includes(e.fileId))));
    const retained = await call('query', 'result_status', { resultId: report.resultId });
    assert.deepEqual(retained.summary, report.summary);
    const exported = await call('query', 'result_export', { resultId: report.resultId, format: 'csv', limit: 10 });
    assert.equal(exported.header, 'index,status,data');
    const batchSearch = await call('run', 'search_start', { scope: { folderId: parentId, evidenceClass: 'image' }, termsSourceId: observed.sourceId, termsOffset: 80, termsLimit: 40 });
    assert.equal(batchSearch.batch.termsTotal, 165); assert.equal(batchSearch.batch.nextTermsOffset, 120);
    assert.equal(batchSearch.summary.found, 40); assert.ok(batchSearch.coverage.reasons.includes('TERMS_BATCH'));
    t.diagnostic(JSON.stringify({ cohort: 300, identifiers: 165, searchAndReportMs: Math.round(performance.now() - started), mcpCalls: metrics.calls - measured.calls,
      parsedResponseBytes: metrics.responseBytes - measured.responseBytes, sqlQueries: sqlQueries - measured.sql,
      source: 'real-db-seeded-publications', storage: 'in-memory-boundary', ocrAccuracy: 'not-certified' }));
    // A changed publication invalidates the retained report and its descendants.
    await pool.query("UPDATE runly_content.job SET state='empty',published_at=now() WHERE file_id=$1::uuid", [photos[0].id]);
    assert.equal((await call('query', 'result_status', { resultId: report.resultId })).error.code, 'source_changed');
  });
  await t.test('reindexing uses web approval, effective policy and an idempotent transactional queue', async () => {
    const prepareArgs = { companyId: company.id, request: { operation: 'files.content.process', input: { fileId: file.id } } };
    const off = await client.callTool({ name: 'runly_files_prepare', arguments: prepareArgs });
    assert.equal(JSON.parse(off.content[0].text).code, 'processing_disabled');
    for (const scope of ['instance', company.id]) await pool.query("INSERT INTO runly_content.policy(scope,config) VALUES ($1,'{\"profile\":\"LIGHT\"}'::jsonb)", [scope]);
    // Readiness is seeded; offline extraction accuracy is a separate real-worker test.
    await pool.query("INSERT INTO runly_content.worker(id,capabilities) VALUES ('synthetic-ready','{\"protocol\":3,\"governor\":\"ready\"}'::jsonb)");
    const prepared = await client.callTool({ name: 'runly_files_prepare', arguments: prepareArgs });
    assert.ok(!prepared.isError, JSON.stringify(prepared));
    const proposal = prepared.structuredContent.data;
    const commitArgs = { companyId: company.id, proposalId: proposal.proposalId };
    const early = await client.callTool({ name: 'runly_files_commit', arguments: commitArgs });
    assert.equal(JSON.parse(early.content[0].text).code, 'approval_required');
    const approve = bearer => fetch(`${base}/mcp/proposals/${proposal.proposalId}`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ approve: true }) });
    assert.equal((await approve(token)).status, 401, 'MCP access token cannot replace web approval');
    assert.equal((await approve(webToken())).status, 200);
    const first = await client.callTool({ name: 'runly_files_commit', arguments: commitArgs });
    assert.ok(!first.isError, JSON.stringify(first));
    assert.equal(first.structuredContent.data.result.queued, true);
    const retry = await client.callTool({ name: 'runly_files_commit', arguments: commitArgs });
    assert.deepEqual(retry.structuredContent, first.structuredContent);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM runly_content.job WHERE file_id=$1::uuid', [file.id])).rows[0].count, 1);
  });
  await db.membership.update({ where: { id: member.id }, data: { enabled: false } });
  assert.ok((await call('query', 'source_status', { sourceId })).error);
  await db.membership.update({ where: { id: member.id }, data: { enabled: true } });
  const row = await state.get('intelligence', sourceId);
  await db.mcpState.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } });
  assert.equal((await call('query', 'source_status', { sourceId })).error.code, 'not_found');
});
