import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileDiscovery } from '../../services/intelligence/file-discovery.js';

test('folder path resolution uses visible hierarchy, not filename search', async () => {
  const rows = [
    { id: 'a', parentId: null, name: 'T2', scope: 'PRIVATE', createdById: 'owner' },
    { id: 'b', parentId: 'a', name: 'Recepción', scope: 'PRIVATE', createdById: 'owner' },
    { id: 'c', parentId: 'b', name: 'Proveedor demo', scope: 'PRIVATE', createdById: 'owner' },
    { id: 'd', parentId: null, name: 'Proveedor demo', scope: 'COMPANY', createdById: 'other' },
    { id: 'e', parentId: 'hidden-parent', name: 'Compartida', scope: 'PRIVATE', createdById: 'other' },
  ];
  const prisma = { fileFolder: { findMany: async () => rows } };
  const service = createFileDiscovery({ prisma, files: { getUserCompanyContext: async () => ({ companyId: 'company', profileId: 'owner', admin: true }) } });
  const ctx = { a: { actorProfileId: 'owner' }, args: { authUserId: 'auth', activeContext: {} } };
  assert.equal((await service.resolve(ctx, 'Mis carpetas/T2/Recepción/Proveedor demo')).folder.id, 'c');
  assert.deepEqual(await service.folderIds(ctx, 'a', true), ['a', 'b', 'c']);
  assert.deepEqual(await service.folderIds(ctx, 'a', false), ['a']);
  const shared = await service.resolve(ctx, 'Carpetas compartidas/Compartida');
  assert.equal(shared.folder.parentId, null);
  await assert.rejects(service.resolve(ctx, 'Mis carpetas/Proveedor demo'));
  await assert.rejects(service.resolve(ctx, 'Mis carpetas/../T2'));
  rows.push({ ...rows[0], id: 'duplicate' });
  await assert.rejects(service.resolve(ctx, 'Mis carpetas/T2'), { code: 'ambiguous_path' });
});
