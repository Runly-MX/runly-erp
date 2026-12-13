import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { createInventoryDeregistrationExport } from '../inventory-deregistration-export.js';

const row = { eventId: 'e1', itemId: 'i1', name: 'Laptop', assetTag: 'A-1', serialNumber: 'SN1', category: 'Cómputo', reason: 'damage', effectiveDate: new Date('2026-01-05'), authorizedAt: new Date('2026-01-05'), authorizedBy: 'Ana', comment: 'ok', reverted: false, act: { folio: 'BAJA-1', itemCount: 1 } };

async function run(options) {
  const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#c00' } }).png().toBuffer();
  const prisma = { invItem: { findMany: async () => [{ id: 'i1', folio: 'F-1', brand: { name: 'Dell' }, files: [{ isCover: true, sortOrder: 0, fileAsset: { bucket: 'b', objectKey: 'k', mimeType: 'image/png', enabled: true } }] }] } };
  const supabaseAdmin = { storage: { from: () => ({ download: async () => ({ data: new Blob([png]) }) }) } };
  const report = { list: async () => ({ data: [row], total: 1 }) };
  const file = await createInventoryDeregistrationExport({ prisma, supabaseAdmin, report }).exportXlsx('c', {}, null, options);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.buffer);
  return workbook;
}

test('bajas export lists every detail and embeds the photo', async () => {
  const workbook = await run({ images: true });
  const sheet = workbook.getWorksheet('Bajas');
  assert.equal(sheet.getRow(2).getCell(4).value, 'Laptop');
  assert.equal(sheet.getRow(2).getCell(6).value, 'Dell');
  assert.equal(sheet.getRow(2).getCell(20).value, 'Daño');
  assert.equal(sheet.getImages().length, 1);
});

test('bajas export without photos has no images', async () => {
  assert.equal((await run({ images: false })).getWorksheet('Bajas').getImages().length, 0);
});
