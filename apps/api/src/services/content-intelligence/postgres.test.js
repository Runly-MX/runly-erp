import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { serve } from '@hono/node-server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createContentIntelligence } from './service.js';
import { createFilesService } from '../files-service.js';
import { createContentIntelligenceRouter } from '../../routes/content-intelligence.js';
import { ENGINE_VERSION, PIPELINE_VERSION } from './policy.js';

const url = process.env.CI_CONTENT_DATABASE_URL;
let db, pool, service, companyId, otherCompany, owner, viewer, file, args, filesService, storage;
let originalBytes = Buffer.from('synthetic original');
const uploads = new Map();
const policy = { profile: 'SMART', historical: true, concurrency: 2 };
const worker = { engine: 'test', protocol: 3, languages: ['spa','eng'], models: {}, cpuLimit: 1, memoryLimit: 1073741824, memoryUsed: 100000000, governor: 'ready' };
const page = text => ({ unit: 1, source: 'ocr', reference: 'Imagen 1', text, engine: { version: 'test', languages: 'spa+eng', model: 'synthetic' } });

before(async () => {
  if (!url) return;
  const target = new URL(url);
  assert.ok(['localhost','127.0.0.1'].includes(target.hostname) && target.pathname === '/content_intelligence_test', 'Only an isolated local test database is allowed');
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
  await pool.query(await readFile(new URL('../../../../../prisma/migrations/20270115000000_content_intelligence/migration.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../../../../../prisma/migrations/20270116000000_content_intelligence_consolidation/migration.sql', import.meta.url), 'utf8'));
  for (const name of ['20270117000000_content_intelligence_heic','20270118000000_content_searchable_pdf','20270119000000_content_derivative_reconcile','20270120000000_content_least_privilege','20270123000000_content_neural_results','20270124000000_content_neural_upgrade_queue','20270125000000_content_media_compatibility','20270127000000_content_temp_jobs']) {
    await pool.query(await readFile(new URL(`../../../../../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  }
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const ids = (await pool.query("SELECT uuidv7() AS a, uuidv7() AS b, uuidv7() AS c, uuidv7() AS d")).rows[0];
  [companyId,otherCompany,owner,viewer] = [ids.a,ids.b,ids.c,ids.d];
  await pool.query('INSERT INTO company(id,name) VALUES ($1,$2),($3,$4)', [companyId,'Empresa sintética',otherCompany,'Otra empresa sintética']);
  file = await db.fileAsset.create({ data: { bucket: 'test', objectKey: 'synthetic.png', originalName: 'Etiqueta sintética.png', mimeType: 'image/png', sizeBytes: 1000,
    entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: companyId, uploadedById: owner, accessScope: 'RESTRICTED' } });
  args = { authUserId: 'unused', activeContext: { companyId, profileId: owner, isAdmin: true, permissionSet: new Set() }, id: file.id };
  const heic = await readFile(new URL('../../../../content-worker/fixtures/label-rotated.heic', import.meta.url));
  const bytes = key => key.startsWith('bulk-') ? Buffer.from('Texto sintético BULK987 para buscar') : key.toLowerCase().endsWith('.heic') ? heic : originalBytes;
  storage = { storage: { from: () => ({ download: async key => ({ data: new Blob([bytes(key)]) }),
    upload: async (key, body) => { uploads.set(key, Buffer.from(body)); return { error: null }; },
    remove: async keys => { keys.forEach(key => uploads.delete(key)); return { error: null }; },
    createSignedUrl: async key => ({ data: { signedUrl: `data:application/octet-stream;base64,${bytes(key).toString('base64')}` } }),
  }) } };
  filesService = createFilesService({ prisma: db, supabaseAdmin: storage });
  service = createContentIntelligence({ prisma: db, filesService, supabaseAdmin: storage });
});
after(async () => { await db?.$disconnect(); await pool?.end(); });

test('PostgreSQL vertical slice: OFF, leases, OCR results, current ACL, revisions and backfill', { skip: !url }, async () => {
  assert.equal((await service.result(args)).state, 'disabled');
  await assert.rejects(service.request(args), /desactivado/);
  assert.equal((await service.search(args, { q: 'ABC123', searchIn: 'content' })).data.length, 0);
  await service.savePolicy('instance', policy, args.activeContext);
  await service.savePolicy(companyId, policy, args.activeContext);
  await assert.rejects(service.request(args), /desconectado/);
  await service.heartbeat('test-worker',{...worker,governor:'paused'});
  await service.request(args);
  assert.equal(await service.claim('test-worker'),null);
  await service.heartbeat('test-worker', worker);
  await assert.rejects(service.request(args), /cola/);
  const job = await service.claim('test-worker');
  assert.ok(job.lease);
  assert.equal((await Promise.all([service.claim('test-worker'), service.claim('test-worker')])).filter(Boolean).length, 0);
  await assert.rejects(service.complete(job.id, '0'.repeat(64), { pages: [page('ABC123')] }), /autorizado/);
  await service.renew(job.id, job.lease, 40);
  await service.renew(job.id, job.lease, 0);
  assert.equal((await service.result(args)).progress, 40);
  const savedBytes = originalBytes;
  originalBytes = Buffer.alloc(2048, 65);
  await service.savePolicy('instance', { ...policy, maxFileBytes: 1024 }, args.activeContext);
  await assert.rejects(async () => new Response(await service.download(job.id, job.lease)).arrayBuffer(), /LIMIT|excesivo/);
  originalBytes = savedBytes;
  await service.savePolicy('instance', policy, args.activeContext);
  await service.complete(job.id, job.lease, { pages: [page('Número de serie ABC123 O0-I1-S5-B8-Z2')] });
  assert.equal((await service.result(args)).state, 'done');
  assert.equal((await service.search(args, { q: 'abc123', searchIn: 'ocr' })).data[0].id, file.id);
  assert.equal((await service.search(args, { q: 'numero', searchIn: 'content' })).data.length, 1);
  const stranger = { ...args, activeContext: { ...args.activeContext, profileId: viewer, isAdmin: false } };
  await assert.rejects(service.result(stranger), /no encontrado/);
  assert.equal((await service.search(stranger, { q: 'ABC123' })).data.length, 0);
  await pool.query("INSERT INTO file_asset_share(file_id,user_id,status) VALUES ($1,$2,'ACCEPTED')", [file.id,viewer]);
  assert.equal((await service.result(stranger)).pages.length, 1);
  assert.equal((await service.search(stranger,{q:'ABC123',workspace:'shared'})).data.length,1);
  assert.equal((await service.search(stranger,{q:'ABC123',workspace:'mine'})).data.length,0);
  await pool.query("UPDATE file_asset_share SET status='REVOKED' WHERE user_id=$1", [viewer]);
  await assert.rejects(service.result(stranger), /no encontrado/);
  const foreign = { ...args, activeContext: { ...args.activeContext, companyId: otherCompany } };
  await assert.rejects(service.result(foreign), /no encontrado/);
  assert.equal((await service.search(foreign, { q: 'ABC123' })).data.length, 0);
  await db.fileAsset.update({ where: { id: file.id }, data: { contentRevision: 2, objectKey: 'revision2.png' } });
  assert.equal((await service.result(args)).state, 'pending');
  assert.equal((await service.search(args, { q: 'ABC123' })).data.length, 0);
  const interrupted = await service.claim('test-worker');
  await service.cancel(args);
  await assert.rejects(service.complete(interrupted.id, interrupted.lease, { pages: [page('stale')] }), /autorizado/);
  await service.request(args, { reprocess: true });
  const expired = await service.claim('test-worker');
  await service.checkpoint(expired.id,expired.lease,{page:page('Checkpoint persistente ABC120XYZ'),totalUnits:2});
  await service.checkpoint(expired.id,expired.lease,{page:page('Checkpoint persistente ABC120XYZ'),totalUnits:2});
  assert.equal((await service.result(args)).completedUnits,1);
  await pool.query("UPDATE runly_content.job SET lease_until=now()-interval '1 second' WHERE id=$1", [expired.id]);
  assert.equal(await service.claim('test-worker'), null);
  await pool.query('UPDATE runly_content.job SET available_at=now() WHERE id=$1', [expired.id]);
  await service.heartbeat('restarted-worker', worker);
  const recovered = await service.claim('restarted-worker');
  assert.deepEqual(recovered.resumeUnits,[1]);
  assert.notEqual(recovered.lease, expired.lease);
  await assert.rejects(service.complete(expired.id, expired.lease, { pages: [page('stale')] }), /autorizado/);
  await service.complete(recovered.id, recovered.lease, { pages: [], errorCode: 'LIMIT' });
  assert.equal((await service.result(args)).state, 'partial');
  const approximate=await service.search(args,{q:'ABC12OXYZ',searchIn:'ocr'});
  assert.equal(approximate.data[0].id,file.id);
  assert.equal(approximate.data[0].contentMatch.approximate,true);
  await db.fileAsset.update({ where: { id: file.id }, data: { enabled: false } });
  await assert.rejects(service.result(args), /no encontrado/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.page')).rows[0].n, 0);
  await db.fileAsset.update({ where: { id: file.id }, data: { enabled: true } });
  await service.backfill(companyId, 'start', {}, args.activeContext);
  await service.backfill(companyId, 'pause', {}, args.activeContext);
  assert.equal((await service.status(companyId)).backfill.find(s => s.kind === 'historical').state, 'paused');
  await service.backfill(companyId, 'resume', {}, args.activeContext);
  const historical = await service.claim('test-worker');
  assert.equal(historical.id != null, true);
  await service.complete(historical.id, historical.lease, { pages: [page('Histórico encontrado')] });
  assert.equal((await service.search(args, { q: 'historico' })).data.length, 1);
  await service.savePolicy('instance', { profile: 'OFF', searchEnabled: true }, args.activeContext);
  assert.equal(await service.claim('test-worker'), null);
  assert.equal((await service.result(args)).state, 'done');
  await service.savePolicy('instance', { profile: 'OFF', searchEnabled: false }, args.activeContext);
  assert.equal((await service.result(args)).pages.length, 0);
  await service.purge(companyId, args.activeContext);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.job')).rows[0].n, 0);
  assert.ok((await service.status('instance')).indexBytes>=0);
  assert.equal((await pool.query('SELECT coalesce(sum(jobs),0)::int AS n FROM runly_content.totals')).rows[0].n,0);
});

test('worker routes fail closed with missing, incorrect or multibyte credentials', { skip: !url }, async () => {
  const app = createContentIntelligenceRouter({ prisma: db, filesService: {}, supabaseAdmin: {}, authMiddleware: async (_c,n) => n(), requirePermission: () => async (_c,n) => n(), env: { RUNLY_CONTENT_WORKER_TOKEN: 'a'.repeat(32) } });
  for (const authorization of ['', 'Bearer wrong', `Bearer ${'ñ'.repeat(32)}`]) {
    const response = await app.request('/content/worker/claim', { method: 'POST', headers: { Authorization: authorization }, body: JSON.stringify({ id: 'test' }) });
    assert.equal(response.status, 401);
  }
});

test('ranked cursor is opaque, scoped and paginates exact before controlled approximate matches', {skip:!url},async()=>{
  await service.savePolicy('instance',policy,args.activeContext);
  await service.savePolicy(companyId,policy,args.activeContext);
  await pool.query(`WITH files AS (
    INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,entity_type,module_key,entity_id,uploaded_by_id,access_scope)
    SELECT 'test','cursor-'||n,'Cursor '||n,'text/plain',50,'AtlasFile','runly.files',$1,$2,'RESTRICTED' FROM generate_series(1,51) n
    RETURNING *), jobs AS (
    INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,quality,published_at,published_state)
    SELECT entity_id,id,content_revision,object_key,'done','balanced',now(),'done' FROM files ON CONFLICT(file_id,revision) DO UPDATE SET state='done',published_at=now(),published_state='done' RETURNING *)
    INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,engine)
    SELECT id,1,'digital','Documento',CASE WHEN object_key='cursor-51' THEN 'CURS0R987' ELSE 'CURSOR987' END,
      CASE WHEN object_key='cursor-51' THEN 'curs0r987' ELSE 'cursor987' END,'{}'::jsonb FROM jobs`,[companyId,owner]);
  const first=await service.search(args,{q:'CURSOR987',searchIn:'content'});
  assert.equal(first.data.length,50);assert.ok(first.data.every(file=>!file.contentMatch.approximate));
  assert.ok(first.nextCursor);assert.ok(!Buffer.from(first.nextCursor,'base64url').toString().includes('cursor987'));
  const second=await service.search(args,{q:'CURSOR987',searchIn:'content',cursor:first.nextCursor});
  assert.equal(second.data.length,1);assert.equal(second.data[0].contentMatch.approximate,true);
  await assert.rejects(service.search({...args,activeContext:{...args.activeContext,profileId:viewer}},{q:'CURSOR987',searchIn:'content',cursor:first.nextCursor}),/Cursor inválido/);
  await assert.rejects(service.search(args,{q:'OTHER987',searchIn:'content',cursor:first.nextCursor}),/Cursor inválido/);
  const invisible=await service.search({...args,activeContext:{...args.activeContext,profileId:viewer,isAdmin:false}},{q:'CURSOR987',searchIn:'content'});
  assert.equal(invisible.data.length,0);
  assert.equal(invisible.nextCursor,null,'No pagination signal may reveal invisible candidate counts');
  await pool.query("DELETE FROM file_asset WHERE object_key LIKE 'cursor-%'");
  await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
});

test('historical scans select source engine/pipeline and empty results without an automatic global reindex', {skip:!url}, async()=>{
  const settings={...policy,automaticProcessing:false};
  await service.savePolicy('instance',settings,args.activeContext);
  await service.savePolicy(companyId,settings,args.activeContext);
  await pool.query("UPDATE runly_content.backfill SET state='cancelled'; UPDATE runly_content.job SET state='cancelled',lease_hash=NULL,lease_until=NULL WHERE state IN ('pending','processing')");
  await service.heartbeat('version-worker',{...worker,engine:ENGINE_VERSION,pipelineVersion:PIPELINE_VERSION});
  const fixtures=[];
  try {
    for(const [name,engine,pipeline,text] of [
      ['old-match','old-synthetic','pipeline-v1','SERIAL-A7'],['old-skip','old-synthetic','pipeline-v0','SERIAL-B8'],
      ['current',ENGINE_VERSION,PIPELINE_VERSION,'SERIAL-C9'],['empty',ENGINE_VERSION,PIPELINE_VERSION,''],
    ]){
      const asset=await db.fileAsset.create({data:{bucket:'test',objectKey:`version-${name}.png`,originalName:`${name}.png`,mimeType:'image/png',sizeBytes:100,
        entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner,accessScope:'RESTRICTED'}});
      fixtures.push(asset);
      await service.request({...args,id:asset.id},{});
      const job=await service.claim('version-worker');
      assert.equal(job.name,asset.originalName);
      await service.complete(job.id,job.lease,{pages:[{...page(text),engine:{version:engine,pipelineVersion:pipeline,models:{},languages:'spa+eng',model:'synthetic'}}]});
    }
    await service.backfill(companyId,'start',{mode:'oldEngine',engineVersion:'old-synthetic',pipelineVersion:'pipeline-v1'},args.activeContext);
    const old=await service.claim('version-worker');
    assert.equal(old.name,fixtures[0].originalName);
    assert.equal((await service.result({...args,id:fixtures[0].id})).pages[0].text,'SERIAL-A7');
    await service.complete(old.id,old.lease,{pages:[{...page('SERIAL-A7'),engine:{version:ENGINE_VERSION,pipelineVersion:PIPELINE_VERSION,models:{},languages:'spa+eng',model:'synthetic'}}]});
    assert.equal(await service.claim('version-worker'),null,'Other source versions must remain published and unqueued');
    await service.backfill(companyId,'start',{mode:'empty'},args.activeContext);
    const empty=await service.claim('version-worker');
    assert.equal(empty.name,fixtures[3].originalName);
    await service.complete(empty.id,empty.lease,{pages:[]});
    assert.equal((await service.result({...args,id:fixtures[1].id})).publishedEngine.pipelineVersion,'pipeline-v0');
  } finally {
    await db.fileAsset.deleteMany({where:{id:{in:fixtures.map(asset=>asset.id)}}});
    await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
  }
});

test('recovery: stored UNSUPPORTED photos are requeued once, valid results never, causes persist', {skip:!url}, async()=>{
  const settings={...policy,automaticProcessing:false};
  await service.savePolicy('instance',settings,args.activeContext);
  await service.savePolicy(companyId,settings,args.activeContext);
  await pool.query("UPDATE runly_content.backfill SET state='cancelled'; UPDATE runly_content.job SET state='cancelled',lease_hash=NULL,lease_until=NULL WHERE state IN ('pending','processing')");
  const media={version:'runly-media-1',formats:['jpeg','png','webp','gif','bmp','tiff','avif','heic','heif'],heif:true,heifInstalled:true,avif:true,libheif:'1.23.7'};
  await service.heartbeat('media-worker',{...worker,media});
  const fixtures=[], baseline=(await service.status(companyId)).recoverable.count; // never-processed images of earlier tests
  const make=async(name,mimeType)=>{const asset=await db.fileAsset.create({data:{bucket:'test',objectKey:`media-${name}`,originalName:name,mimeType,sizeBytes:100,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner,accessScope:'RESTRICTED'}}); fixtures.push(asset); return asset;};
  const processed=async(asset,outcome)=>{await service.request({...args,id:asset.id},{}); const job=await service.claim('media-worker');
    assert.equal(job.id && job.name,asset.originalName); await service.complete(job.id,job.lease,outcome); return job;};
  try {
    const legacy=await make('IMG_0001.HEIC','application/octet-stream');
    const valid=await make('ok.png','image/png');
    const disabled=await make('IMG_0002.heic','image/heic');
    await processed(legacy,{pages:[],errorCode:'UNSUPPORTED'});
    await pool.query("UPDATE runly_content.job SET error_detail=NULL WHERE file_id=$1",[legacy.id]); // a result written before structured causes
    await processed(valid,{pages:[page('VALID-1')]});
    await processed(disabled,{pages:[],errorCode:'UNSUPPORTED',errorDetail:{cause:'FORMAT_DISABLED',format:'heic',mediaVersion:'runly-media-1'}});
    const stored=(await pool.query("SELECT error_detail FROM runly_content.job WHERE file_id=$1",[disabled.id])).rows[0];
    assert.equal(stored.error_detail.cause,'FORMAT_DISABLED');
    assert.equal((await service.result({...args,id:disabled.id})).errorDetail.cause,'FORMAT_DISABLED');
    assert.equal((await service.status(companyId)).recoverable.count,baseline+2);
    await service.backfill(companyId,'start',{mode:'recoverable',previousState:'unsupported'},args.activeContext);
    const first=await service.claim('media-worker'), second=await service.claim('media-worker');
    assert.deepEqual([first.name,second.name].sort(),[disabled.originalName,legacy.originalName].sort());
    assert.equal(await service.claim('media-worker'),null,'A valid published result is never requeued');
    const recovered=first.name===legacy.originalName?first:second, still=recovered===first?second:first;
    await service.complete(recovered.id,recovered.lease,{pages:[page('HEIC-OK')],media:{version:'runly-media-1',format:'heic',width:4032,height:3024}});
    await service.complete(still.id,still.lease,{pages:[],errorCode:'UNSUPPORTED',errorDetail:{cause:'CORRUPT',format:'heic',mediaVersion:'runly-media-1'}});
    assert.equal((await service.result({...args,id:legacy.id})).pages[0].text,'HEIC-OK');
    assert.equal((await service.result({...args,id:legacy.id})).media.format,'heic');
    assert.equal((await service.status(companyId)).recoverable.count,baseline,'The same media version never reselects a file it could not read');
    const outcome=(await pool.query("SELECT state,recovered_from FROM runly_content.job WHERE recovered_from IS NOT NULL ORDER BY state")).rows;
    assert.deepEqual(outcome.map(row=>row.state),['done','unsupported']);
  } finally {
    await db.fileAsset.deleteMany({where:{id:{in:fixtures.map(asset=>asset.id)}}});
    await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
  }
});

test('current folder ACL, ownership and company moves apply to existing derived text', { skip: !url }, async () => {
  await service.savePolicy('instance', policy, args.activeContext);
  await service.savePolicy(companyId, policy, args.activeContext);
  await service.heartbeat('test-worker', worker);
  const folders = (await pool.query('INSERT INTO file_folder(company_id) VALUES ($1),($1) RETURNING id', [companyId])).rows;
  await pool.query('INSERT INTO file_folder_member(folder_id,user_id) VALUES ($1,$2)', [folders[0].id,viewer]);
  const entry = await db.fileAsset.create({ data: { bucket: 'test', objectKey: 'folder.txt', originalName: 'Privado.txt', mimeType: 'text/plain', sizeBytes: 100,
    entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: companyId, uploadedById: owner, accessScope: 'RESTRICTED', folderId: folders[0].id } });
  const job = await service.claim('test-worker');
  await service.complete(job.id, job.lease, { pages: [page('FOLDERSECRET987')] });
  const reader = { ...args, id: entry.id, activeContext: { ...args.activeContext, profileId: viewer, isAdmin: false } };
  assert.equal((await service.result(reader)).pages.length, 1);
  await db.fileAsset.update({ where: { id: entry.id }, data: { folderId: folders[1].id } });
  await assert.rejects(service.result(reader), /no encontrado/);
  await db.fileAsset.update({ where: { id: entry.id }, data: { uploadedById: viewer, folderId: null } });
  assert.equal((await service.result(reader)).pages.length, 1);
  const formerOwner = { ...args, id: entry.id, activeContext: { ...args.activeContext, isAdmin: false } };
  await assert.rejects(service.result(formerOwner), /no encontrado/);
  await db.fileAsset.update({ where: { id: entry.id }, data: { entityId: otherCompany } });
  await assert.rejects(service.result(reader), /no encontrado/);
  assert.equal((await service.search(args, { q: 'FOLDERSECRET987' })).data.length, 0);
  await service.savePolicy('instance', { profile: 'OFF' }, args.activeContext);
});

test('live paused workers accept bounded new-file admission and resume without a historical scan', {skip:!url},async()=>{
  await service.savePolicy('instance',policy,args.activeContext);
  await service.savePolicy(companyId,policy,args.activeContext);
  await pool.query("UPDATE runly_content.worker SET heartbeat_at=now()-interval '100 seconds'");
  await service.heartbeat('test-worker',{...worker,governor:'paused'});
  const entry=await db.fileAsset.create({data:{bucket:'test',objectKey:'paused.png',originalName:'Pausa.png',mimeType:'image/png',sizeBytes:1000,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner,accessScope:'RESTRICTED'}});
  const result=await service.result({...args,id:entry.id});
  assert.equal(result.state,'pending');
  assert.equal(await service.claim('test-worker'),null);
  await service.heartbeat('test-worker',worker);
  const job=await service.claim('test-worker');
  await service.complete(job.id,job.lease,{pages:[page('PAUSED987')]});
  assert.equal((await service.result({...args,id:entry.id})).state,'done');
  await db.fileAsset.delete({where:{id:entry.id}});
  await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
});

test('resilience and isolation: stale heartbeat, duplicate requests, deletion mid-job and cross-company text', {skip:!url},async()=>{
  await service.savePolicy('instance',policy,args.activeContext);
  await service.savePolicy(companyId,policy,args.activeContext);
  await service.savePolicy(otherCompany,policy,{...args.activeContext,companyId:otherCompany});
  await pool.query("UPDATE runly_content.worker SET heartbeat_at=now()-interval '120 seconds'");
  const make=(company,name)=>db.fileAsset.create({data:{bucket:'test',objectKey:name,originalName:name,mimeType:'image/png',sizeBytes:1000,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:company,uploadedById:owner,accessScope:'RESTRICTED'}});
  const mine=await make(companyId,'iso-a.png'),theirs=await make(otherCompany,'iso-b.png');
  const ctx=(entry,company)=>({...args,id:entry.id,activeContext:{...args.activeContext,companyId:company}});
  const jobs=id=>pool.query('SELECT count(*)::int AS n FROM runly_content.job WHERE file_id=$1',[id]).then(r=>r.rows[0].n);
  await assert.rejects(service.request(ctx(mine,companyId)),/desconectado/,'an expired heartbeat must count as no worker');
  assert.equal(await service.claim('test-worker'),null);
  assert.equal(await jobs(mine.id),0);
  await service.heartbeat('test-worker',worker);
  await Promise.allSettled([service.request(ctx(mine,companyId)),service.request(ctx(mine,companyId))]);
  assert.equal(await jobs(mine.id),1,'duplicate requests must not create duplicate jobs');
  await service.request(ctx(theirs,otherCompany)).catch(()=>{});
  const claimed=[];
  for(let i=0;i<3;i++){const job=await service.claim('test-worker');if(job)claimed.push(job);}
  assert.ok(claimed.length>=1);
  const byFile=async job=>(await pool.query('SELECT file_id FROM runly_content.job WHERE id=$1',[job.id])).rows[0].file_id;
  const doomed=claimed[0];
  const doomedFile=await byFile(doomed);
  await db.fileAsset.delete({where:{id:doomedFile}});
  await assert.rejects(service.complete(doomed.id,doomed.lease,{pages:[page('DELETEDMIDJOB987')]}),/autorizado|no encontrado/);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM runly_content.page WHERE text LIKE '%DELETEDMIDJOB987%'")).rows[0].n,0,'no derived text may outlive a deleted file');
  for(const job of claimed.filter(job=>job.id!==doomed.id))await service.complete(job.id,job.lease,{pages:[page('CROSSCOMPANY987')]}).catch(()=>{});
  const foreignOnly=(await service.search(args,{q:'CROSSCOMPANY987'})).data.every(entry=>entry.id!==theirs.id);
  assert.ok(foreignOnly,'text of another company must not be searchable');
  await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
});

test('real isolated Docker worker: historical image -> download -> OCR -> indexed search', { skip: !url || process.env.CI_CONTENT_DOCKER !== '1', timeout: 300000 }, async () => {
  const run = promisify(execFile);
  const image = process.env.CI_CONTENT_WORKER_IMAGE || 'runly-content-test';
  const ownedResources=['--label','project=runly','--label',`session=${process.env.CI_CONTENT_SESSION??`content-ocr-test-${process.pid}`}`,
    '--label',`commit=${process.env.CI_CONTENT_EXPECTED_SHA??'working-tree'}`,'--label',`expires=${new Date(Date.now()+3600000).toISOString()}`,
    '--log-opt','max-size=10m','--log-opt','max-file=3'];
  const corpusDir = fileURLToPath(new URL('../../../../content-worker', import.meta.url));
  const generated = await run('docker', ['run','--rm','--network','none','--mount',`type=bind,source=${corpusDir},target=/tests,readonly`,
    ...ownedResources,'--label','purpose=synthetic-fixture','--cpus','1','--memory','256m',
    '--workdir','/tests',image,'python3','-c',"from test_worker import label; import sys; label().save(sys.stdout.buffer, 'PNG')"], { encoding: 'buffer', maxBuffer: 2000000 });
  originalBytes = generated.stdout;
  assert.equal(originalBytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a','The fixture stream must contain only a PNG');
  const workerToken = 'synthetic-test-worker-key-with-no-production-access';
  const app = createContentIntelligenceRouter({ prisma: db, filesService, supabaseAdmin: storage,
    authMiddleware: async (c, next) => { c.set('companyId', companyId); c.set('userId', owner); c.set('authUserId', 'synthetic'); c.set('tenantContext', { isAdmin: true, isCompanyAdmin: true, permissionSet: new Set() }); return next(); },
    requirePermission: () => async (_c,next) => next(), env: { RUNLY_CONTENT_WORKER_TOKEN: workerToken } });
  const server = serve({ fetch: app.fetch, hostname: '0.0.0.0', port: 0 });
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const name = 'runly-content-e2e-test';
  const workerNames = [name];
  const createdWorkerIds=[];
  const startWorker = async (containerName, id, cpus = '1', memory = '1g') => {
    const created=await run('docker', ['run','--detach','--name',containerName,'--cpus',cpus,'--memory',memory,'--pids-limit','64','--read-only',
    ...ownedResources,'--label','purpose=worker-api-integration',
    '--tmpfs','/tmp:size=268435456,mode=1777,noexec,nosuid,nodev','--cap-drop','ALL','--security-opt','no-new-privileges:true',
    '--env',`RUNLY_CONTENT_API_URL=http://host.docker.internal:${port}`,'--env',`RUNLY_CONTENT_WORKER_TOKEN=${workerToken}`,
    '--env',`RUNLY_CONTENT_WORKER_ID=${id}`,'--mount',`type=bind,source=${fileURLToPath(new URL('../../../../content-worker/worker.py', import.meta.url))},target=/app/worker.py,readonly`,
    '--mount',`type=bind,source=${fileURLToPath(new URL('../../../../content-worker/media.py', import.meta.url))},target=/app/media.py,readonly`, image]);
    createdWorkerIds.push(created.stdout.trim());
    return created;
  };
  try {
    // OFF uploads do not queue; explicit historical activation later discovers the same original.
    const historic = await db.fileAsset.create({ data: { bucket: 'test', objectKey: 'historic.png', originalName: 'Etiqueta histórica.png', mimeType: 'image/png', sizeBytes: originalBytes.length,
      entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: companyId, uploadedById: owner, accessScope: 'RESTRICTED' } });
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM runly_content.job WHERE file_id=$1', [historic.id])).rows[0].n, 0);
    await service.savePolicy('instance', policy, args.activeContext);
    await service.savePolicy(companyId, policy, args.activeContext);
    await service.backfill(companyId, 'start', {}, args.activeContext);
    await startWorker(name, 'e2e-test');
    let output;
    const started = Date.now();
    while (Date.now() - started < 70000) {
      output = await service.result({ ...args, id: historic.id });
      if (['done','failed','unsupported'].includes(output.state)) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(output.state, 'done', JSON.stringify({state:output.state,errorCode:output.errorCode,quality:output.quality}));
    assert.ok(output.pages.some(p => p.source === 'ocr' && p.text.includes('ABC123XYZ')), JSON.stringify(output.pages.map(p => p.text)));
    const response = await app.request('/content/search?q=ABC123XYZ&searchIn=ocr');
    assert.equal(response.status, 200);
    assert.ok((await response.json()).data.some(f => f.id === historic.id));
    const unchanged = await db.fileAsset.findUnique({ where: { id: historic.id } });
    assert.equal(unchanged.contentRevision, 1);
    assert.equal(unchanged.objectKey, 'historic.png');
    console.log(JSON.stringify({ e2e: 'historical-ocr-search', elapsedMs: Date.now()-started, recognized: output.pages[0].text }));
    // Acceptance: an iPhone photo stored as octet-stream that the old worker left UNSUPPORTED is recovered without re-uploading.
    if (process.env.CI_CONTENT_MEDIA === '1') {
      await service.savePolicy(companyId, { ...policy, automaticProcessing: false }, args.activeContext); // the old upload is not requeued by the trigger
      const photo = await db.fileAsset.create({ data: { bucket: 'test', objectKey: 'iphone/IMG_0042.HEIC', originalName: 'IMG_0042.HEIC',
        mimeType: 'application/octet-stream', sizeBytes: 38885, entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: companyId,
        uploadedById: owner, accessScope: 'RESTRICTED' } });
      await pool.query(`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,error_code,quality,priority,finished_at)
        VALUES ($1,$2,1,$3,'unsupported','UNSUPPORTED','balanced',10,now())`, [companyId, photo.id, photo.objectKey]);
      assert.equal((await service.result({ ...args, id: photo.id })).state, 'unsupported');
      let recoverable = 0;
      for (const begin = Date.now(); Date.now() - begin < 30000 && !recoverable; await new Promise(resolve => setTimeout(resolve, 500))) {
        recoverable = (await service.status(companyId)).recoverable?.count ?? 0; // needs the real worker's media heartbeat
      }
      assert.ok(recoverable >= 1, 'The live worker must report HEIC as decodable');
      await service.backfill(companyId, 'start', { mode: 'recoverable', format: 'heic' }, args.activeContext);
      let recovered;
      for (const begin = Date.now(); Date.now() - begin < 90000; await new Promise(resolve => setTimeout(resolve, 500))) {
        recovered = await service.result({ ...args, id: photo.id });
        if (['done','failed','unsupported','partial','empty'].includes(recovered.state) && recovered.media) break;
      }
      assert.equal(recovered.state, 'done', JSON.stringify({ state: recovered.state, errorCode: recovered.errorCode, errorDetail: recovered.errorDetail }));
      assert.equal(recovered.media.format, 'heic');
      assert.equal(recovered.media.declaredMime, 'application/octet-stream');
      const ocr = recovered.pages[0];
      assert.ok(ocr.text.includes('ABC123XYZ'), ocr.text);
      assert.deepEqual([ocr.engine.canvas.width, ocr.engine.canvas.height], [1800, 800], 'EXIF/irot orientation applied once');
      assert.ok(ocr.words.some(word => word.text.includes('ABC123XYZ')), 'Word boxes exist for the viewer overlay');
      assert.ok((await service.search(args, { q: 'ABC123XYZ', searchIn: 'content' })).data.some(f => f.id === photo.id));
      const display = [...uploads.entries()].find(([key]) => key.includes(photo.id));
      assert.ok(display && display[1].subarray(8, 12).toString() === 'WEBP', 'A bounded WebP display copy was stored');
      assert.equal(recovered.displayPreview?.available, true);
      const stored = await db.fileAsset.findUnique({ where: { id: photo.id } });
      assert.deepEqual([stored.objectKey, stored.mimeType, stored.contentRevision], ['iphone/IMG_0042.HEIC', 'application/octet-stream', 1]);
      const jobs = (await pool.query('SELECT state,recovered_from FROM runly_content.job WHERE file_id=$1', [photo.id])).rows;
      assert.deepEqual(jobs, [{ state: 'done', recovered_from: 'unsupported' }]);
      console.log(JSON.stringify({ e2e: 'heic-recovery', media: recovered.media, recognized: ocr.text, displayBytes: display[1].length }));
    }
    if (process.env.CI_CONTENT_BENCH === '1') {
      await service.savePolicy('instance', { profile: 'OFF' }, args.activeContext);
      await pool.query(`INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,entity_type,module_key,entity_id,uploaded_by_id,access_scope)
        SELECT 'test','bulk-'||n,'Documento '||n||'.txt','text/plain',50,'AtlasFile','runly.files',$1,$2,'RESTRICTED'
        FROM generate_series(1,1000) n`, [companyId,owner]);
      const limits = { profile: 'SMART', historical: true, maxPending: 20, concurrency: 4 };
      await service.savePolicy('instance', limits, args.activeContext);
      await service.savePolicy(companyId, limits, args.activeContext);
      await service.backfill(companyId, 'start', { mime: 'text/' }, args.activeContext);
      for (let n=2; n<=4; n++) workerNames.push(`${name}-${n}`);
      await Promise.all(workerNames.slice(1).map((containerName, n) => startWorker(containerName, `e2e-${n+2}`, '0.25', '512m')));
      const begin = Date.now();
      let count = 0, maximumQueue = 0;
      const latencies = [];
      while (Date.now()-begin < 220000) {
        const at = performance.now();
        const [stats] = (await pool.query(`SELECT count(*) FILTER(WHERE j.state='done')::int AS done,
          count(*) FILTER(WHERE j.state IN ('pending','processing'))::int AS pending
          FROM runly_content.job j JOIN file_asset f ON f.id=j.file_id WHERE f.object_key LIKE 'bulk-%'`)).rows;
        latencies.push(performance.now()-at);
        count = stats.done;
        maximumQueue = Math.max(maximumQueue, stats.pending);
        if (count === 1000) break;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      latencies.sort((a,b) => a-b);
      console.log(JSON.stringify({ benchmark: '1000-historical-text-files', done: count, seconds: (Date.now()-begin)/1000, maximumQueue,
        statisticsQueryP95Ms: latencies[Math.floor(latencies.length*0.95)] }));
      assert.equal(count, 1000);
      assert.ok(maximumQueue <= 20);
      assert.equal((await service.search(args, { q: 'BULK987', searchIn: 'content' })).data.length, 50);
      const plan = await pool.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT job_id FROM runly_content.page WHERE search_vector @@ to_tsquery('simple','bulk987')");
      console.log(JSON.stringify({ ftsPlan: plan.rows[0]['QUERY PLAN'] }));
    }
  } finally {
    try { if (createdWorkerIds.length) await run('docker', ['rm','--force',...createdWorkerIds]); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});

test('derivatives: one per revision, stale ones are dropped, every removal records its Storage object, cascade included', { skip: !url }, async () => {
  const [{ id: pdf }] = (await pool.query(`INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,entity_id,updated_at)
    VALUES ('test','derivatives/a.pdf','a.pdf','application/pdf',100,$1,now()) RETURNING id`, [companyId])).rows;
  const insert = () => pool.query(`INSERT INTO runly_content.derivative(company_id,file_id,revision,object_key,state,storage_key,bucket)
    VALUES ($1,$2,1,'derivatives/a.pdf','done','content-derivatives/x/y/1.pdf','test') RETURNING id`, [companyId, pdf]);
  await insert();
  await assert.rejects(insert, /duplicate key/);                                   // a single copy per file revision
  await pool.query("UPDATE file_asset SET content_revision=2 WHERE id=$1", [pdf]);
  assert.equal((await pool.query('SELECT count(*)::int n FROM runly_content.derivative WHERE file_id=$1', [pdf])).rows[0].n, 1); // not yet cleaned
  await service.claim('nobody').catch(() => null);                                  // maintenance runs on claim
  await pool.query("DELETE FROM runly_content.derivative WHERE file_id=$1", [pdf]);
  const orphan = (await pool.query("SELECT bucket,storage_key FROM runly_content.derivative_orphan WHERE storage_key='content-derivatives/x/y/1.pdf'")).rows;
  assert.ok(orphan.length >= 1, 'row removal must record the object for deletion');
  await insert().catch(() => null);
  const before = (await pool.query('SELECT count(*)::int n FROM runly_content.derivative_orphan')).rows[0].n;
  await pool.query('DELETE FROM file_asset WHERE id=$1', [pdf]);                    // ON DELETE CASCADE
  assert.ok((await pool.query('SELECT count(*)::int n FROM runly_content.derivative_orphan')).rows[0].n > before, 'cascade must record the object too');
  await assert.rejects(pool.query("INSERT INTO runly_content.derivative_orphan(bucket,storage_key) VALUES ('test','somewhere-else/x.pdf')"), /check/i); // drain table can only name derivative keys
});

test('least privilege: trigger functions grant EXECUTE to no one else, and triggers still fire for a non-owner writer', { skip: !url }, async () => {
  const acl = (await pool.query(`SELECT p.proname, p.proacl::text AS acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='runly_content'`)).rows;
  assert.equal(acl.length, 4);
  for (const { proname, acl: a } of acl) assert.ok(a && !/(^\{|,)=X/.test(a), `${proname} must not keep the PUBLIC EXECUTE grant (${a})`);
  await pool.query(`DROP ROLE IF EXISTS ci_priv_writer`);
  await pool.query(`CREATE ROLE ci_priv_writer NOLOGIN`);
  try {
    await pool.query(`GRANT USAGE ON SCHEMA runly_content TO ci_priv_writer; GRANT ALL ON ALL TABLES IN SCHEMA runly_content TO ci_priv_writer; GRANT ALL ON file_asset TO ci_priv_writer`);
    const client = await pool.connect();
    try {
      await client.query('SET ROLE ci_priv_writer');
      await assert.rejects(client.query('SELECT runly_content.enqueue_file()'), /permission denied for function/);
      await client.query(`INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,entity_id) VALUES ('test','priv/a.png','a.png','image/png',10,$1)`, [companyId]);
      await client.query(`UPDATE file_asset SET content_revision=content_revision+1 WHERE object_key='priv/a.png'`);
    } finally { await client.query('RESET ROLE').catch(() => {}); client.release(); }
  } finally {
    await pool.query(`DELETE FROM file_asset WHERE object_key='priv/a.png'`);
    await pool.query(`REVOKE ALL ON ALL TABLES IN SCHEMA runly_content FROM ci_priv_writer; REVOKE ALL ON file_asset FROM ci_priv_writer; REVOKE USAGE ON SCHEMA runly_content FROM ci_priv_writer; DROP ROLE ci_priv_writer`);
  }
});

test('reprocessing stages an entire version, keeps the published result on failure and swaps codes/index atomically', {skip:!url}, async()=>{
  const settings={...policy,retries:1};
  await service.savePolicy('instance',settings,args.activeContext);
  await service.savePolicy(companyId,settings,args.activeContext);
  await pool.query("UPDATE runly_content.job SET state='cancelled',lease_hash=NULL,lease_until=NULL WHERE state IN ('pending','processing')");
  await service.heartbeat('atomic-worker',worker);
  const entry=await db.fileAsset.create({data:{bucket:'test',objectKey:'atomic.png',originalName:'Atomic.png',mimeType:'image/png',sizeBytes:100,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner,accessScope:'RESTRICTED'}});
  const requestArgs={...args,id:entry.id};
  const initial=await service.claim('atomic-worker');
  await service.complete(initial.id,initial.lease,{pages:[page('OLD-SERIAL-AB123')]});
  const before=await service.result(requestArgs);
  await service.request(requestArgs,{reprocess:true,quality:'accurate'});
  const failed=await service.claim('atomic-worker');
  assert.equal(failed.id,initial.id,'A reprocess must not delete its job or published pages');
  const replacement={...page('NEW-SERIAL-ZX789'),words:[{text:'NEW-SERIAL-ZX789',x:1,y:1,width:90,height:10,confidence:99,line:0}],
    codes:[{value:'QRVALUE987',format:'QR Code',x:10,y:20,width:30,height:30,polygon:[10,20,40,20,40,50,10,50]}],
    engine:{version:ENGINE_VERSION,pipelineVersion:PIPELINE_VERSION,model:'synthetic',languages:'spa+eng',models:{},
      canvas:{width:200,height:100,coordinateSpace:'exif-oriented-image'}}};
  await service.checkpoint(failed.id,failed.lease,{page:replacement,totalUnits:1});
  assert.equal((await service.result(requestArgs)).pages[0].text,'OLD-SERIAL-AB123');
  assert.equal((await service.search(args,{q:'OLD-SERIAL-AB123'})).data.length,1);
  assert.equal((await service.search(args,{q:'NEW-SERIAL-ZX789'})).data.length,0);
  assert.equal((await service.search(args,{q:'QRVALUE987'})).data.length,0);
  await service.complete(failed.id,failed.lease,{pages:[],errorCode:'PARSER'});
  assert.equal((await service.result(requestArgs)).publishedAt.toISOString(),before.publishedAt.toISOString());
  assert.equal((await service.result(requestArgs)).pages[0].text,'OLD-SERIAL-AB123');
  await service.request(requestArgs,{reprocess:true,quality:'accurate'});
  const incomplete=await service.claim('atomic-worker');
  await service.complete(incomplete.id,incomplete.lease,{pages:[replacement],partial:true});
  const retained=await service.result(requestArgs);
  assert.equal(retained.pages[0].text,'OLD-SERIAL-AB123','A partial retry must not replace the previous result');
  assert.equal(retained.showingPreviousResult,true);
  await service.request(requestArgs,{reprocess:true,quality:'accurate'});
  const next=await service.claim('atomic-worker');
  assert.deepEqual(next.resumeUnits,[]);
  await service.checkpoint(next.id,next.lease,{page:replacement,totalUnits:1});
  await pool.query("CREATE FUNCTION runly_content.reject_publication() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'publication test failure'; END $$; CREATE TRIGGER reject_publication BEFORE INSERT ON runly_content.page FOR EACH ROW EXECUTE FUNCTION runly_content.reject_publication()");
  try {
    await assert.rejects(service.complete(next.id,next.lease,{pages:[]}),/publication test failure/);
    assert.equal((await service.result(requestArgs)).pages[0].text,'OLD-SERIAL-AB123');
    assert.equal((await service.search(args,{q:'OLD-SERIAL-AB123'})).data.length,1);
  } finally {
    await pool.query('DROP TRIGGER reject_publication ON runly_content.page; DROP FUNCTION runly_content.reject_publication()');
  }
  // Force publication between the metadata and page reads. The response must
  // contain one entire published version, including its selection reset token.
  let publishedBetweenReads=false;
  const snapshotDb=new Proxy(db,{get(target,key){
    if(key!=='$transaction')return Reflect.get(target,key);
    return (callback,options)=>target.$transaction(tx=>callback(new Proxy(tx,{get(connection,property){
      if(property!=='$queryRaw')return Reflect.get(connection,property);
      return async (strings,...values)=>{
        const value=await connection.$queryRaw(strings,...values);
        if(!publishedBetweenReads&&strings.join('').includes('published_at AS "publishedAt"')){
          publishedBetweenReads=true;
          await service.complete(next.id,next.lease,{pages:[]});
        }
        return value;
      };
    }})),options);
  }});
  const reader=createContentIntelligence({prisma:snapshotDb,filesService,supabaseAdmin:storage});
  const snapshot=await reader.result(requestArgs);
  assert.equal(publishedBetweenReads,true);
  assert.equal(snapshot.pages[0].text,'OLD-SERIAL-AB123');
  assert.equal(snapshot.publishedAt.toISOString(),before.publishedAt.toISOString());
  const published=await service.result(requestArgs);
  assert.equal(published.pages[0].text,'NEW-SERIAL-ZX789');
  assert.equal(published.pages[0].codes[0].value,'QRVALUE987');
  assert.equal(published.publishedEngine.pipelineVersion,PIPELINE_VERSION);
  assert.equal((await service.search(args,{q:'OLD-SERIAL-AB123'})).data.length,0);
  assert.equal((await service.search(args,{q:'NEW-SERIAL-ZX789'})).data.length,1);
  const codeMatch=(await service.search(args,{q:'QRVALUE987'})).data[0];
  assert.ok(codeMatch.contentMatch.snippet.includes('QRVALUE987'));
  assert.equal((await db.fileAsset.findUnique({where:{id:entry.id}})).contentRevision,1);
  const attempts=(await pool.query('SELECT count(*)::int AS n FROM runly_content.attempt WHERE job_id=$1',[initial.id])).rows[0].n;
  assert.equal(attempts,4,'Attempt history survives reprocessing; retries reset per generation');
  await assert.rejects(service.backfill(companyId,'start',{mode:'lowQuality'},args.activeContext),/calibrada/);
  await db.fileAsset.delete({where:{id:entry.id}});
  await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
});


test('obsolete workers cannot compose PDFs from the new polygon word geometry', {skip:!url}, async()=>{
  await service.savePolicy('instance',policy,args.activeContext);
  await service.savePolicy(companyId,policy,args.activeContext);
  await pool.query("UPDATE runly_content.job SET state='cancelled',lease_hash=NULL,lease_until=NULL WHERE state IN ('pending','processing')");
  const asset=await db.fileAsset.create({data:{bucket:'test',objectKey:'protocol.pdf',originalName:'protocol.pdf',mimeType:'application/pdf',sizeBytes:100,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner}});
  try {
    await pool.query("INSERT INTO runly_content.derivative(company_id,file_id,revision,object_key) VALUES ($1,$2,1,'protocol.pdf')",[companyId,asset.id]);
    await service.heartbeat('pdf-protocol-worker',{...worker,protocol:2});
    assert.equal(await service.claimDerivative('pdf-protocol-worker'),null);
    await service.heartbeat('pdf-protocol-worker',worker);
    assert.equal((await service.claimDerivative('pdf-protocol-worker')).name,asset.originalName);
  } finally {
    await db.fileAsset.delete({where:{id:asset.id}});
    await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
  }
});

test('upgrade invalidates old leases and checkpoints, preserves searchable publication and pauses only historical scans', {skip:!url}, async()=>{
  await service.savePolicy('instance',policy,args.activeContext);
  await service.savePolicy(companyId,policy,args.activeContext);
  await pool.query("UPDATE runly_content.job SET state='cancelled',lease_hash=NULL,lease_until=NULL WHERE state IN ('pending','processing')");
  const asset=await db.fileAsset.create({data:{bucket:'test',objectKey:'upgrade.png',originalName:'upgrade.png',mimeType:'image/png',sizeBytes:100,
    entityType:'AtlasFile',moduleKey:'runly.files',entityId:companyId,uploadedById:owner}});
  const requestArgs={...args,id:asset.id};
  try {
    await service.heartbeat('upgrade-worker',worker);
    const initial=await service.claim('upgrade-worker');
    await service.complete(initial.id,initial.lease,{pages:[page('UPGRADE-SERIAL-007')]});
    await service.request(requestArgs,{reprocess:true,quality:'accurate'});
    const old=await service.claim('upgrade-worker');
    await service.checkpoint(old.id,old.lease,{page:page('UNPUBLISHED-OLD-CHECKPOINT'),totalUnits:2});
    await pool.query('UPDATE runly_content.job SET generation_attempts=99 WHERE id=$1',[old.id]);
    await pool.query("INSERT INTO runly_content.backfill(company_id,kind,state,cursor) VALUES ($1,'historical','running',$2),($1,'new','running',$2) ON CONFLICT(company_id,kind) DO UPDATE SET state='running',cursor=EXCLUDED.cursor",[companyId,asset.id]);
    const policies=(await pool.query('SELECT * FROM runly_content.policy ORDER BY scope')).rows;
    const original=await db.fileAsset.findUnique({where:{id:asset.id}});
    await pool.query(await readFile(new URL('../../../../../prisma/migrations/20270124000000_content_neural_upgrade_queue/migration.sql',import.meta.url),'utf8'));
    assert.deepEqual((await pool.query('SELECT * FROM runly_content.policy ORDER BY scope')).rows,policies);
    assert.deepEqual(await db.fileAsset.findUnique({where:{id:asset.id}}),original);
    assert.equal((await service.result(requestArgs)).pages[0].text,'UPGRADE-SERIAL-007');
    assert.equal((await service.search(args,{q:'UPGRADE-SERIAL-007'})).data.length,1);
    await assert.rejects(service.checkpoint(old.id,old.lease,{page:page('STALE'),totalUnits:1}),/autorizado|expirado/);
    const scans=(await pool.query('SELECT kind,state,cursor FROM runly_content.backfill WHERE company_id=$1 ORDER BY kind',[companyId])).rows;
    assert.equal(scans.find(s=>s.kind==='historical').state,'paused');
    assert.equal(scans.find(s=>s.kind==='new').state,'running');
    assert.ok(scans.every(s=>s.cursor===asset.id));
    const next=await service.claim('upgrade-worker');
    assert.equal(next.id,old.id);
    assert.deepEqual(next.resumeUnits,[]);
    assert.equal(next.policy.quality,'accurate');
    assert.equal((await pool.query('SELECT generation_attempts FROM runly_content.job WHERE id=$1',[next.id])).rows[0].generation_attempts,1);
    await service.complete(next.id,next.lease,{pages:[page('NEW-UPGRADE-SERIAL-007')]});
    assert.equal((await service.result(requestArgs)).pages[0].text,'NEW-UPGRADE-SERIAL-007');
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM runly_content.attempt WHERE job_id=$1 AND error_code='ENGINE_UPGRADE'",[old.id])).rows[0].n,1);
  } finally {
    await db.fileAsset.delete({where:{id:asset.id}});
    await service.savePolicy('instance',{profile:'OFF'},args.activeContext);
  }
});
