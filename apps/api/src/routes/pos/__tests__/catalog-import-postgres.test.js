import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createCatalogImportService, TEMPLATE_HEADERS } from '../../catalog/catalog-import-service.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa exclusivamente la base local desechable commerce_test.');

describe('Commerce Pro catalog import/export on PostgreSQL', { skip: !url }, () => {
  let db, svc, n = 0;
  const batch = Date.now();
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); svc = createCatalogImportService({ prisma: db }); });
  after(async () => { await db?.$disconnect(); });
  const csv = (lines) => Buffer.from([TEMPLATE_HEADERS.join(','), ...lines].join('\n'));

  it('previews without writing, applies once, is idempotent, keeps cost history and neutralizes formulas on export', async () => {
    const s = ++n;
    const company = await db.company.create({ data: { id: await uuid(), name: 'Imp', slug: `imp-${batch}-${s}` } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Op', email: `imp-${batch}-${s}@example.test` } });
    await db.membership.create({ data: { id: await uuid(), companyId: company.id, userId: actor.id } });
    await db.catalogCategory.create({ data: { id: await uuid(), companyId: company.id, name: 'Abarrotes', slug: 'abarrotes' } });
    await db.catalogProduct.create({ data: { id: await uuid(), companyId: company.id, name: 'Existente', slug: 'existente', sku: 'A-1', price: 10, currency: 'MXN', barcode: '111' } });
    const file = csv([
      'A-1,Existente,111,12.50,Abarrotes,Marca X,3,,4.2500',
      'B-2,Nuevo,222,5,Abarrotes,,,KG,2',
      'B-2,Repetido,333,5,,,,,',
      'C-3,Sin precio,,,,,,,',
      'D-4,Mala categoria,,1,Fantasma,,,,',
      'E-5,Barcode ajeno,111,1,,,,,',
    ]);
    const p = await svc.preview(company.id, file, 'x.csv', { allowCost: true });
    assert.deepEqual(p.summary, { CREATE: 1, UPDATE: 1, UNCHANGED: 0, ERROR: 4 });
    assert.equal(await db.catalogProduct.count({ where: { companyId: company.id } }), 1, 'preview writes nothing');
    await assert.rejects(svc.apply(company.id, actor.id, file, 'x.csv', { allowCost: true }), /filas con errores/);
    const r = await svc.apply(company.id, actor.id, file, 'x.csv', { skipErrors: true, allowCost: true });
    assert.deepEqual([r.created, r.updated, r.skipped], [1, 1, 4]);
    const again = await svc.apply(company.id, actor.id, file, 'x.csv', { skipErrors: true, allowCost: true });
    assert.equal(again.replay, true);
    assert.equal(await db.catalogProduct.count({ where: { companyId: company.id } }), 2);
    const a = await db.catalogProduct.findFirst({ where: { companyId: company.id, sku: 'A-1' } });
    assert.equal(a.price.toString(), '12.5'); assert.equal(a.brand, 'Marca X');
    assert.equal(await db.catalogProductCost.count({ where: { companyId: company.id } }), 2);
    await assert.rejects(svc.preview(company.id, file, 'x.csv', { allowCost: false }), /costos/);
    // export round trip, cost only on request, formula neutralized
    await db.catalogProduct.update({ where: { id: a.id }, data: { name: '=SUM(A1)' } });
    const ex = await svc.build(company.id, { format: 'xlsx', includeCost: false });
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(ex.buffer);
    const ws = wb.worksheets[0];
    assert.equal(ws.getRow(1).cellCount, TEMPLATE_HEADERS.length - 1);
    assert.ok([...Array(ws.rowCount)].some((_, i) => ws.getRow(i + 1).getCell(2).value === "'=SUM(A1)"));
    const other = await svc.preview(company.id, Buffer.from(TEMPLATE_HEADERS.slice(0, -1).join(',') + '\nA-1,Existente,111,12.5,Abarrotes,Marca X,3,'), 'x.csv', { allowCost: false });
    assert.equal(other.rows[0].action, 'UPDATE');
  });
});
