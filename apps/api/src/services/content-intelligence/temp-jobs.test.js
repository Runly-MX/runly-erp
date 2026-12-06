// Temporary recognition jobs (Home 2.2 U4b) against an isolated local PostgreSQL:
//   CI_CONTENT_DATABASE_URL=postgres://...@127.0.0.1:<port>/content_intelligence_temp_test node --test temp-jobs.test.js
// The schema is rebuilt from the real migrations; nothing here can reach a shared database.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { createContentIntelligence } from './service.js';
import { detectMime } from './temp-jobs.js';

const url = process.env.CI_CONTENT_DATABASE_URL;
let db, pool, service, A, B, alice, bob;
const objects = new Map();
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const worker = { engine: 'test', protocol: 3, languages: ['spa', 'eng'], models: {}, cpuLimit: 1, memoryLimit: 4294967296, memoryUsed: 1, governor: 'ready' };
const page = (text) => ({ unit: 1, source: 'ocr', reference: 'Imagen 1', text, engine: { version: 'test', languages: 'spa+eng', model: 'synthetic' } });
const admin = () => ({ companyId: A, profileId: alice, isAdmin: true, permissionSet: new Set() });
const sessionA = 'session-aaaa-1111';
const ctx = (companyId, profileId) => ({ companyId, profileId });

before(async () => {
  if (!url) return;
  const target = new URL(url);
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && target.pathname === '/content_intelligence_temp_test', 'Only an isolated local test database is allowed');
  pool = new pg.Pool({ connectionString: url });
  await pool.query(`DROP SCHEMA IF EXISTS runly_content CASCADE;
    DROP TABLE IF EXISTS file_asset_share,file_folder_member,file_folder,file_asset,audit_log,company CASCADE;
    DROP TYPE IF EXISTS file_visibility;
    CREATE TYPE file_visibility AS ENUM ('PRIVATE','INTERNAL','PUBLIC');
    CREATE TABLE company(id uuid PRIMARY KEY DEFAULT uuidv7(),name text,enabled boolean DEFAULT true);
    CREATE TABLE file_asset(id uuid PRIMARY KEY DEFAULT uuidv7(),bucket text NOT NULL,object_key text NOT NULL,original_name text NOT NULL,
      mime_type text NOT NULL,size_bytes int NOT NULL,checksum text,content_revision int NOT NULL DEFAULT 1,office_lock text,office_lock_expires_at timestamp,
      access_scope text NOT NULL DEFAULT 'COMPANY',creation_key text,visibility file_visibility NOT NULL DEFAULT 'PRIVATE',module_key text,entity_type text,entity_id uuid,
      uploaded_by_id uuid,metadata jsonb,enabled boolean NOT NULL DEFAULT true,is_cover boolean DEFAULT false,sort_order int DEFAULT 0,folder_id uuid,
      created_at timestamp NOT NULL DEFAULT now(),updated_at timestamp NOT NULL DEFAULT now());
    CREATE TABLE file_asset_share(id uuid PRIMARY KEY DEFAULT uuidv7(),file_id uuid,user_id uuid,role text DEFAULT 'VIEWER',status text DEFAULT 'PENDING',
      invited_by_id uuid,created_at timestamp DEFAULT now(),updated_at timestamp DEFAULT now(),UNIQUE(file_id,user_id));
    CREATE TABLE file_folder(id uuid PRIMARY KEY DEFAULT uuidv7(),company_id uuid,parent_id uuid);
    CREATE TABLE file_folder_member(id uuid PRIMARY KEY DEFAULT uuidv7(),folder_id uuid,user_id uuid);
    CREATE TABLE audit_log(id uuid PRIMARY KEY DEFAULT uuidv7(),company_id uuid,actor_id uuid,module_key text,entity_type text,entity_id uuid,action text,
      before jsonb,after jsonb,metadata jsonb,created_at timestamp DEFAULT now());`);
  for (const name of ['20270115000000_content_intelligence', '20270116000000_content_intelligence_consolidation', '20270117000000_content_intelligence_heic', '20270118000000_content_searchable_pdf',
    '20270119000000_content_derivative_reconcile', '20270120000000_content_least_privilege', '20270123000000_content_neural_results', '20270124000000_content_neural_upgrade_queue',
    '20270125000000_content_media_compatibility', '20270127000000_content_temp_jobs']) await pool.query(await readFile(new URL(`../../../../../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const ids = (await pool.query('SELECT uuidv7() AS a, uuidv7() AS b, uuidv7() AS c, uuidv7() AS d')).rows[0];
  [A, B, alice, bob] = [ids.a, ids.b, ids.c, ids.d];
  await pool.query('INSERT INTO company(id,name) VALUES ($1,$2),($3,$4)', [A, 'Empresa A', B, 'Empresa B']);
  const storage = { storage: { from: () => ({
    upload: async (key, body) => { objects.set(key, Buffer.from(body)); return { error: null }; },
    remove: async (keys) => { keys.forEach((key) => objects.delete(key)); return { error: null }; },
    createSignedUrl: async (key) => ({ data: { signedUrl: `data:application/octet-stream;base64,${(objects.get(key) ?? Buffer.alloc(0)).toString('base64')}` } }),
  }) } };
  service = createContentIntelligence({ prisma: db, filesService: {}, supabaseAdmin: storage });
});
after(async () => { await db?.$disconnect(); await pool?.end(); });
const clear = () => pool.query('DELETE FROM runly_content.temp_job');

test('magic bytes decide the type; unsupported files are refused', () => {
  assert.equal(detectMime(PNG), 'image/png');
  assert.equal(detectMime(Buffer.from('%PDF-1.7\n')), 'application/pdf');
  assert.equal(detectMime(Buffer.from('MZ\x90\x00 an executable renamed .png')), null);
});

test('recognition off: a clear, coded refusal and nothing stored', { skip: !url }, async () => {
  await assert.rejects(service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'x.png' }), (e) => e.code === 'OCR_DISABLED' && /no está activado/.test(e.message));
  assert.equal(objects.size, 0);
});

test('lifecycle: create, claim by the same worker, download, checkpoint, complete, read, no trace in Archivos or search', { skip: !url }, async () => {
  await service.savePolicy('instance', { profile: 'SMART', concurrency: 2 }, admin());
  await service.savePolicy(A, { profile: 'SMART', concurrency: 2 }, admin());
  await service.heartbeat('w1', worker);
  const created = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'etiqueta.png' });
  assert.equal(created.state, 'pending');
  assert.equal(objects.size, 1);
  const job = await service.claim('w1');
  assert.equal(job.id, created.id);
  assert.equal(job.preview, false);
  assert.equal(job.mimeType, 'image/png');
  assert.deepEqual(Buffer.from(await new Response(await service.download(job.id, job.lease)).arrayBuffer()), PNG);
  await assert.rejects(service.download(job.id, '0'.repeat(64)), /autorizado/);
  await service.renew(job.id, job.lease, 30);
  await service.checkpoint(job.id, job.lease, { page: page('Serie ABC123'), totalUnits: 1 });
  assert.equal((await service.complete(job.id, job.lease, { pages: [page('Serie ABC123')] })).state, 'done');
  const read = await service.temp.status(ctx(A, alice), sessionA, created.id);
  assert.equal(read.state, 'done');
  assert.equal(read.pages[0].text, 'Serie ABC123');
  // The original is gone as soon as the job ends.
  assert.equal(objects.size, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM file_asset')).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.job')).rows[0].n, 0);
  assert.equal((await service.search({ authUserId: 'x', activeContext: admin() }, { q: 'ABC123', searchIn: 'content' })).data.length, 0);
});

test('isolation: another person, session or company never sees the job; cross-checks on every request', { skip: !url }, async () => {
  await clear();
  const created = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'a.png' });
  for (const [c, s] of [[ctx(A, bob), sessionA], [ctx(B, alice), sessionA], [ctx(A, alice), 'session-bbbb-2222']]) {
    await assert.rejects(service.temp.status(c, s, created.id), /ya no está disponible/);
    await assert.rejects(service.temp.cancel(c, s, created.id), /ya no está disponible/);
    assert.equal((await service.temp.discard(c, s, created.id)).removed, 0);
  }
  assert.equal((await service.temp.status(ctx(A, alice), sessionA, created.id)).state, 'pending');
});

test('cancel, discard (logout / company switch) and expiry leave no row and no object behind', { skip: !url }, async () => {
  await clear(); objects.clear();
  const one = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: '1.png' });
  const two = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: '2.png' });
  const three = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: '3.png' });
  assert.equal(objects.size, 3);
  await service.temp.cancel(ctx(A, alice), sessionA, one.id);
  assert.equal((await service.temp.status(ctx(A, alice), sessionA, one.id)).state, 'cancelled');
  assert.equal(objects.size, 2, 'the original of a cancelled job is removed');
  assert.equal((await service.temp.discard(ctx(A, alice), sessionA, two.id)).removed, 1);
  await pool.query("UPDATE runly_content.temp_job SET expires_at=now()-interval '1 minute' WHERE id=$1", [three.id]);
  await service.temp.sweep();
  assert.equal(objects.size, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.temp_job WHERE id=ANY($1)', [[two.id, three.id]])).rows[0].n, 0);
  assert.equal((await service.temp.discard(ctx(A, alice), sessionA)).removed, 1, 'discarding the whole session removes what is left (the cancelled row)');
});

test('a cancelled or expired job cannot be claimed or answered', { skip: !url }, async () => {
  await clear();
  const a = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'a.png' });
  await service.temp.cancel(ctx(A, alice), sessionA, a.id);
  assert.equal(await service.claim('w1'), null);
  const b = await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'b.png' });
  const job = await service.claim('w1');
  assert.equal(job.id, b.id);
  await service.temp.cancel(ctx(A, alice), sessionA, b.id);
  await assert.rejects(service.complete(job.id, job.lease, { pages: [page('tarde')] }), /autorizado/);
});

test('limits: per person, per company, oversized and unsupported files; policy changes stop a running job', { skip: !url }, async () => {
  await clear();
  for (let i = 0; i < 3; i += 1) await service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: `${i}.png` });
  await assert.rejects(service.temp.create(ctx(A, alice), sessionA, { buffer: PNG, name: 'otra.png' }), (e) => e.status === 429);
  await assert.rejects(service.temp.create(ctx(A, bob), sessionA, { buffer: Buffer.from('MZ not an image'), name: 'x.png' }), (e) => e.status === 415);
  await assert.rejects(service.temp.create(ctx(A, bob), sessionA, { buffer: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]), name: 'big.png' }), (e) => e.status === 413);
  const job = await service.claim('w1');
  await service.savePolicy(A, { profile: 'SMART', concurrency: 2, paused: true }, admin());
  await assert.rejects(service.renew(job.id, job.lease, 10), /detenido/);
  await assert.rejects(service.temp.create(ctx(A, bob), sessionA, { buffer: PNG, name: 'p.png' }), (e) => e.code === 'OCR_PAUSED');
  await service.savePolicy(A, { profile: 'SMART', concurrency: 2 }, admin());
});

test('one worker slot alternates between interactive and permanent work: neither starves', { skip: !url }, async () => {
  await clear();
  await service.savePolicy('instance', { profile: 'SMART', concurrency: 1 }, admin());
  await service.savePolicy(A, { profile: 'SMART', concurrency: 1 }, admin());
  const file = await db.fileAsset.create({ data: { bucket: 'runly-files', objectKey: 'perm.png', originalName: 'perm.png', mimeType: 'image/png', sizeBytes: 100,
    entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: A, uploadedById: alice, accessScope: 'RESTRICTED' } });
  await pool.query("UPDATE runly_content.job SET state='pending',available_at=now()");
  const claims = [];
  for (let i = 0; i < 4; i += 1) {
    await service.temp.create(ctx(A, i % 2 ? bob : alice), `session-cccc-${i}`, { buffer: PNG, name: `t${i}.png` });
    const job = await service.claim('w1');
    claims.push(job?.name);
    if (job) await service.complete(job.id, job.lease, { pages: [page(`x${i}`)] });
  }
  assert.ok(claims.includes('perm.png'), `the permanent job gets its turn between interactive ones: ${claims}`);
  assert.ok(claims.some((n) => n?.startsWith('t')), 'interactive jobs are served');
});

// The real worker image reads a temporary job through the real HTTP routes (upload, claim, source, checkpoint, result, status).
//   CI_CONTENT_DOCKER=1 [CI_CONTENT_WORKER_IMAGE=runly-content-test] CI_CONTENT_DATABASE_URL=... node --test temp-jobs.test.js
test('real isolated Docker worker: upload over HTTP -> OCR -> text, original gone, nothing in Archivos', { skip: !url || process.env.CI_CONTENT_DOCKER !== '1', timeout: 300000 }, async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const { serve } = await import('@hono/node-server');
  const { createContentIntelligenceRouter } = await import('../../routes/content-intelligence.js');
  const run = promisify(execFile);
  const image = process.env.CI_CONTENT_WORKER_IMAGE || 'runly-content-test';
  const labels = ['--label', 'project=runly', '--label', `session=temp-ocr-test-${process.pid}`, '--label', `expires=${new Date(Date.now() + 3600000).toISOString()}`];
  const corpusDir = fileURLToPath(new URL('../../../../content-worker', import.meta.url));
  const generated = await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${corpusDir},target=/tests,readonly`, ...labels,
    '--workdir', '/tests', image, 'python3', '-c', "from test_worker import label; import sys; label().save(sys.stdout.buffer, 'PNG')"], { encoding: 'buffer', maxBuffer: 2000000 });
  const png = generated.stdout;
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const token = 'synthetic-test-worker-key-with-no-production-access';
  const storage = { storage: { from: () => ({
    upload: async (key, body) => { objects.set(key, Buffer.from(body)); return { error: null }; },
    remove: async (keys) => { keys.forEach((key) => objects.delete(key)); return { error: null }; },
    createSignedUrl: async (key) => ({ data: { signedUrl: `data:application/octet-stream;base64,${(objects.get(key) ?? Buffer.alloc(0)).toString('base64')}` } }),
  }) } };
  const app = createContentIntelligenceRouter({ prisma: db, filesService: {}, supabaseAdmin: storage,
    authMiddleware: async (c, next) => { c.set('companyId', A); c.set('userId', alice); c.set('authUserId', 'synthetic'); c.set('tenantContext', { isAdmin: true, isCompanyAdmin: true, permissionSet: new Set() }); return next(); },
    requirePermission: () => async (_c, next) => next(), env: { RUNLY_CONTENT_WORKER_TOKEN: token } });
  const server = serve({ fetch: app.fetch, hostname: '0.0.0.0', port: 0 });
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const name = 'runly-temp-ocr-e2e';
  const headers = { 'X-Work-Session': sessionA };
  try {
    await clear(); objects.clear();
    await service.savePolicy('instance', { profile: 'SMART', concurrency: 1 }, admin());
    await service.savePolicy(A, { profile: 'SMART', concurrency: 1 }, admin());
    await run('docker', ['run', '--detach', '--name', name, '--cpus', '1', '--memory', '1g', '--pids-limit', '64', '--read-only', ...labels, '--tmpfs', '/tmp:size=268435456,mode=1777,noexec,nosuid,nodev',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--env', `RUNLY_CONTENT_API_URL=http://host.docker.internal:${server.address().port}`, '--env', `RUNLY_CONTENT_WORKER_TOKEN=${token}`,
      '--env', 'RUNLY_CONTENT_WORKER_ID=temp-e2e',
      // The image's own worker unless the working tree's is requested (CI_CONTENT_MOUNT=1, for an image built from the same tree).
      ...(process.env.CI_CONTENT_MOUNT === '1' ? ['--mount', `type=bind,source=${fileURLToPath(new URL('../../../../content-worker', import.meta.url))},target=/app,readonly`] : []), image]);
    const form = new FormData();
    form.set('file', new Blob([png], { type: 'image/png' }), 'etiqueta.png');
    const started = Date.now();
    const post = await app.request('/content/temp', { method: 'POST', headers, body: form });
    assert.equal(post.status, 202);
    const { data } = await post.json();
    let out;
    while (Date.now() - started < 120000) {
      out = (await (await app.request(`/content/temp/${data.id}`, { headers })).json()).data;
      if (['done', 'failed', 'unsupported', 'partial', 'empty'].includes(out.state)) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.equal(out.state, 'done', JSON.stringify(out));
    assert.ok(out.pages.some((p) => p.source === 'ocr' && p.text.includes('ABC123XYZ')), JSON.stringify(out.pages.map((p) => p.text)));
    assert.equal((await app.request(`/content/temp/${data.id}`, { headers: { 'X-Work-Session': 'session-other-9999' } })).status, 404);
    assert.equal(objects.size, 0, 'the original is removed once the job ends');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM file_asset')).rows[0].n, 0);
    assert.equal((await app.request(`/content/temp/${data.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.temp_job')).rows[0].n, 0);
    console.log(JSON.stringify({ e2e: 'temp-ocr', elapsedMs: Date.now() - started, recognized: out.pages[0].text }));
  } finally {
    if (process.env.CI_CONTENT_LOGS) { const l = await run('docker', ['logs', '--tail', '15', name]).catch(() => ({})); console.log(String(l.stdout ?? '') + String(l.stderr ?? '')); }
    await run('docker', ['rm', '-f', name]).catch(() => {});
    server.close();
  }
});
