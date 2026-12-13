import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createContentIntelligence } from '../../services/content-intelligence/service.js';
import { createFilesService } from '../../services/files-service.js';

const path = process.env.RUNLY_M05C_LAB_STATE;
test('legacy search ranks only visible files and binds filters to cursors', { skip: !path }, async t => {
  const lab = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(new URL(lab.databaseUrl).hostname, '127.0.0.1');
  assert.equal(new URL(lab.databaseUrl).pathname, '/runly_mcp_test');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: lab.databaseUrl }) });

  let cleanup = async () => {};
  t.after(async () => { try { await cleanup(); } finally { await db.$disconnect(); } });
  const prelude = (await readFile(new URL('../../../../../prisma/migrations/20260902000000_chat_message_search/migration.sql', import.meta.url), 'utf8')).split('-- Normalised body:')[0];
  // Use actual migration SQL, since schema push omits extensions/functions.
  for (const statement of prelude.split(';').filter(s => s.trim())) await db.$executeRawUnsafe(statement);
  const [{ id: tag }] = await db.$queryRaw`SELECT uuidv7()::text AS id`;
  const company = await db.company.create({ data: { name: 'Search ACL synthetic', slug: tag } });
  const profiles = [];
  cleanup = async () => {
    await db.$executeRaw`DELETE FROM runly_content.policy WHERE scope=${company.id}`;
    await db.fileAsset.deleteMany({ where: { entityId: company.id } });
    await db.company.delete({ where: { id: company.id } });
    await db.userProfile.deleteMany({ where: { id: { in: profiles.map(p => p.id) } } });
  };
  for (let n = 0; n < 2; n++) {
    const [{ id }] = await db.$queryRaw`SELECT uuidv7()::text AS id`;
    profiles.push(await db.userProfile.create({ data: { authUserId: id, email: `${id}@example.test`, displayName: 'Synthetic search' } }));
  }
  const args = { authUserId: profiles[0].authUserId, activeContext: { companyId: company.id, profileId: profiles[0].id, isAdmin: false, permissionSet: new Set() } };
  const files = createFilesService({ prisma: db });
  const service = createContentIntelligence({ prisma: db, filesService: files });
  await db.$executeRaw`INSERT INTO runly_content.policy(scope,config) VALUES (${company.id},'{"profile":"SMART"}'::jsonb)`;
  // Metadata-only placeholders exercise ACL pagination; no OCR output is seeded.
  const assets = [];
  for (let n = 0; n < 122; n++) assets.push(await db.fileAsset.create({ data: { bucket: 'test', objectKey: `acl-${n}`, originalName: `ACLTEST ${n}`, mimeType: 'text/plain', sizeBytes: 1, entityType: 'AtlasFile', moduleKey: 'runly.files', entityId: company.id, uploadedById: profiles[n % 2].id, accessScope: 'RESTRICTED' } }));
  const hidden = assets[1];
  await db.$executeRaw`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,quality) VALUES (${company.id}::uuid,${hidden.id}::uuid,1,${hidden.objectKey},'pending','balanced')`;
  const query = { q: 'ACLTEST', searchIn: 'all' };
  const first = await service.search(args, query);
  assert.equal(first.data.length, 50);
  assert.equal(first.pendingProcessing, false, 'hidden pending work cannot change the hint');
  assert.ok(first.nextCursor);
  const second = await service.search(args, { ...query, cursor: first.nextCursor });
  assert.equal(second.data.length, 11);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.data, ...second.data].map(f => f.id)).size, 61);
  assert.ok([...first.data, ...second.data].every(f => f.uploadedById === profiles[0].id));
  for (const changed of [{ mime: 'image/' }, { workspace: 'mine' }, { kind: 'generic' }, { limit: 10 }, { moduleKey: 'other' }, { folderId: 'root' }, { record: 'other' }]) await assert.rejects(service.search(args, { ...query, ...changed, cursor: first.nextCursor }), /Cursor inválido/);
  const privateOnly = await service.search(args, { q: 'ACLTEST 1', searchIn: 'all', workspace: 'shared' });
  assert.deepEqual(privateOnly.data, []);
  assert.equal(privateOnly.nextCursor, null);
  assert.equal(privateOnly.pendingProcessing, false);
});
