import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { compareSerials, comparisonTable, extractIdentifiers, inspectAttachment, sniff } from '../attachments.js';
import { displayNumber, suggestHeader } from '../sheet-shape.js';

async function workbook(fill) {
  const wb = new ExcelJS.Workbook();
  fill(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('the real signature decides the type; a renamed file is rejected', () => {
  assert.equal(sniff(Buffer.from('%PDF-1.7 ...'), 'a.pdf'), 'pdf');
  assert.equal(sniff(Buffer.from('serie\n001\n'), 'a.csv'), 'csv');
  assert.throws(() => sniff(Buffer.from('%PDF-1.7'), 'a.xlsx'), /no coincide/);
  assert.throws(() => sniff(Buffer.from([0x4d, 0x5a, 0x90, 0]), 'a.csv'), /no coincide/);
  assert.throws(() => sniff(Buffer.from('MZ\0\0'), 'a.txt'), /no coincide/);
});

test('XLSX: every sheet, header row detected, text kept as shown, formulas not evaluated', async () => {
  const buffer = await workbook((wb) => {
    const s = wb.addWorksheet('Equipos');
    s.addRow(['Reporte de equipos']);
    s.addRow([]);
    s.addRow(['Nombre', 'No. de serie']);
    s.addRow(['Switch', '00123']);
    s.addRow([]);
    s.addRow(['Router', { formula: 'HYPERLINK("http://x")', result: 'SN-9' }]);
    wb.addWorksheet('Otra').addRow(['x']);
  });
  const out = await inspectAttachment({ buffer, name: 'equipos.xlsx' });
  assert.equal(out.kind, 'sheet');
  assert.equal(out.sheets.length, 2);
  const [sheet] = out.sheets;
  assert.equal(sheet.headerRow, 3);
  assert.equal(sheet.headerConfidence, 'high');
  assert.deepEqual(sheet.rows.find((r) => r.n === 3).c, ['Nombre', 'No. de serie']);
  const rows = sheet.rows.map((r) => [r.n, ...r.c]);
  assert.deepEqual(rows.find((r) => r[0] === 4), [4, 'Switch', '00123']);
  assert.deepEqual(rows.find((r) => r[0] === 6), [6, 'Router', 'SN-9']);
});

test('XLSX with macros or a zip bomb is refused before ExcelJS opens it', async () => {
  const base = await workbook((wb) => wb.addWorksheet('A').addRow(['serie']));
  const macro = await JSZip.loadAsync(base);
  macro.file('xl/vbaProject.bin', 'x');
  await assert.rejects(inspectAttachment({ buffer: await macro.generateAsync({ type: 'nodebuffer' }), name: 'm.xlsx' }), /macros/);
  const bomb = await JSZip.loadAsync(base);
  bomb.file('xl/media/big.bin', Buffer.alloc(40 * 1024 * 1024));
  const packed = await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await assert.rejects(inspectAttachment({ buffer: packed, name: 'b.xlsx' }), /sospechosa/);
});

test('CSV with semicolons and Latin-1 keeps leading zeros and row numbers', async () => {
  const out = await inspectAttachment({ buffer: Buffer.from('Ubicación;Serie\nBodega;00123\n\nOficina;=1+1\n', 'latin1'), name: 'x.csv' });
  const [sheet] = out.sheets;
  assert.equal(sheet.headerRow, 1);
  assert.deepEqual(sheet.rows.map((r) => [r.n, r.c[1]]), [[1, 'Serie'], [2, '00123'], [4, '=1+1']]);
});

test('numbers keep the zeros their format shows; lost precision is flagged, never invented', async () => {
  assert.deepEqual(displayNumber(123, 'General'), { text: '123', lossy: false });
  assert.deepEqual(displayNumber(123, '00000'), { text: '00123', lossy: false });
  assert.deepEqual(displayNumber(42, '"SN-"000000'), { text: 'SN-000042', lossy: false });
  assert.deepEqual(displayNumber(123456, '000'), { text: '123456', lossy: false });
  assert.equal(displayNumber(1234567890123456789, '0').text, '1234567890123456768');
  assert.equal(displayNumber(1234567890123456789, '0').lossy, true);
  const buffer = await workbook((wb) => {
    const s = wb.addWorksheet('S');
    s.addRow(['Serie', 'Texto']);
    const r = s.addRow([123, '00123']);
    r.getCell(1).numFmt = '00000';
    s.addRow([98765432109876543, '1.23457E+11']);
    s.addRow([77, 'x']);
  });
  const [sheet] = (await inspectAttachment({ buffer, name: 's.xlsx' })).sheets;
  assert.deepEqual(sheet.rows.map((r) => r.c), [['Serie', 'Texto'], ['00123', '00123'], ['98765432109876544', '1.23457E+11'], ['77', 'x']]);
  assert.deepEqual(sheet.lossy, { 0: 1, 1: 1 });
});

test('header suggestion: title above, table without headers, two-line header', () => {
  const rows = (...list) => list.map((cells, i) => ({ n: i + 1, cells }));
  assert.deepEqual(suggestHeader(rows(['Inventario 2026'], ['Nombre', 'Serie', 'Marca'], ['Switch', 'FOC1234', 'Cisco'])), { headerRow: 2, confidence: 'high' });
  assert.deepEqual(suggestHeader(rows(['FOC1234', '00123'], ['FOC9999', '00456'])), { headerRow: null, confidence: 'low' });
  assert.deepEqual(suggestHeader(rows(['Equipo', 'Datos', 'Datos'], ['Nombre', 'Serie', 'Marca'], ['Switch', 'FOC1234', 'Cisco'])).headerRow, 2);
  assert.equal(suggestHeader(rows(['Nombre', 'Marca'], ['Switch', 'Cisco'])).confidence, 'low');
});

test('document text yields identifier candidates', () => {
  assert.deepEqual(extractIdentifiers('Equipo SN-0042A, serie 00123. Ver acta 2026 y FOC1234X.'), ['SN-0042A', '00123', 'FOC1234X']);
});

test('comparison: one category per row, scope reaches SQL, out-of-scope equals nonexistent', async () => {
  const seen = [];
  const prisma = {
    // Only "abc-1" is a permitted item; "hidden-9" exists in another area, so the scoped SQL never returns it.
    $queryRaw: async (strings, ...values) => { seen.push(values.at(-1)); return values.find(Array.isArray)?.includes('abc-1') ? [{ id: 'i1', key: 'abc-1' }] : []; },
    invItem: { findMany: async () => [{ id: 'i1', name: 'Switch', assetTag: 'A1', serialNumber: 'ABC-1', status: 'available', adminStatus: 'registered' }] },
  };
  const out = await compareSerials(prisma, {
    companyId: '01a104ec-6405-7281-87f3-5f80cef7a306', scope: { all: false, roles: new Map([['a1', 'viewer']]), own: {} },
    values: [{ row: 2, value: ' abc-1 ' }, { row: 3, value: 'ABC-1' }, { row: 4, value: '' }, { row: 5, value: 'hidden-9' }, { row: 6, value: 'nope-1' }, { row: 7, value: 'x'.repeat(200) }],
  });
  assert.deepEqual(out.rows.map((r) => r.result), ['found', 'duplicate', 'empty', 'not_found', 'not_found', 'invalid']);
  assert.equal(out.rows[1].firstRow, 2);
  assert.deepEqual(out.counts, { found: 1, multiple: 0, not_found: 2, duplicate: 1, empty: 1, invalid: 1 });
  assert.match(seen[0].sql, /area_id = ANY/);
  const hidden = out.rows[3];
  const missing = out.rows[4];
  assert.deepEqual(Object.keys(hidden), Object.keys(missing));
  const table = comparisonTable(out, 'not_found');
  assert.deepEqual(table.rows.map((r) => r.slice(2)), [['No encontrado en tus áreas', '', '', '', '', '', '', ''], ['No encontrado en tus áreas', '', '', '', '', '', '', '']]);
});
