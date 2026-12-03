import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogProductService } from '../catalog-product-service.js';
import { createProductsRouter } from '../products-routes.js';

test('catalog covers expose their authorized file revision while retaining the legacy image URL', async () => {
  const queries = [];
  const service = createCatalogProductService({
    prisma: { $queryRawUnsafe: async (sql, ...values) => {
      queries.push({ sql, values });
      return [{ id: 'file-a', bucket: 'private', object_key: 'photo.jpg', content_revision: 3 }];
    } },
    supabaseAdmin: { storage: { from: () => ({ createSignedUrls: async () => ({ data: [{ signedUrl: 'https://storage.example.test/legacy' }] }) }) } },
  });
  const [row] = await service.resolveImageUrls([{ id: 'product', cover_asset_id: 'file-a' }], { companyId: 'company-a' });
  assert.equal(row.cover_content_revision, 3);
  assert.equal(row.image_url, 'https://storage.example.test/legacy');
  assert.match(queries[0].sql, /entity_id = .*::uuid AND enabled = true/);
  assert.equal(queries[0].values.at(-1), 'company-a');
});

test('catalog image resolution restricts candidates to enabled covers in the same company', async () => {
  let calls = 0;
  const service = createCatalogProductService({ prisma: { $queryRawUnsafe: async (sql, company, ids) => {
    calls++;
    assert.match(sql, /p\.company_id=\$1::uuid AND p\.enabled=true/);
    assert.match(sql, /f\.entity_id=p\.company_id AND f\.enabled=true/);
    assert.equal(company, 'company-a');
    assert.deepEqual(ids, ['foreign-file', 'non-cover']);
    return [];
  } } });
  assert.deepEqual(await service.resolveProductImageUrls({ companyId: 'company-a', identity: 'reader', fileIds: ['foreign-file', 'non-cover'], variant: 'card' }), {});
  assert.equal(calls, 1);
});

test('catalog image routes enforce catalog permission, validate bounds and never require Files access', async () => {
  const permissions = [], calls = [], fileId = '018f0000-0000-7000-8000-000000000001';
  const app = createProductsRouter({ prisma: {}, requirePermission: permission => async (c, next) => {
    permissions.push(permission); c.set('companyId', 'company-a'); await next();
  }, productSvc: { resolveProductImageUrls: async input => { calls.push(input); return { [fileId]: 'https://storage.example.test/cover' }; } } });
  const request = body => app.request('/catalog/products/image-urls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await request({ fileIds: [fileId], variant: 'card' })).status, 200);
  assert.equal(calls[0].companyId, 'company-a');
  assert.equal((await request({ fileIds: Array(51).fill(fileId) })).status, 400);
  assert.equal((await request({ fileIds: ['invalid'] })).status, 400);
  assert.equal((await request({ fileIds: [fileId], variant: '__proto__' })).status, 400);
  assert.equal(calls.length, 1);
  assert.ok(permissions.every(p => p === 'catalog.products.read'));
});
