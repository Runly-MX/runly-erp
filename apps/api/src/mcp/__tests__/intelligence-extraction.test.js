import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extractIsolated } from '../../services/intelligence/extraction.js';
import { inspectZip } from '../../services/intelligence/safe-zip.js';

test('real CSV, JSON and XML preserve identifier strings and reject unsafe XML', async () => {
  const csv = await extractIsolated(Buffer.from('serial,amount\n00123,001.20\n'), { name: 'test.csv' });
  assert.deepEqual(csv.tables[0].rows[0].values, ['00123', '001.20']);
  const json = await extractIsolated(Buffer.from('[{"serial":"00123","amount":1234567890123456789}]'), { name: 'test.json' });
  assert.equal(json.tables[0].records[0].amount, '1234567890123456789');
  await assert.rejects(extractIsolated(Buffer.from('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'), { name: 'test.xml' }));
  const xml = await extractIsolated(Buffer.from('<invoice><serial>00123</serial></invoice>'), { name: 'test.xml' });
  assert.match(xml.pages[0].text, /00123/);
  assert.equal(xml.tables[0].records[0]['invoice.serial'], '00123');
});

test('real XLSX multi-sheet values, zero formats, cached formulas and provenance', async () => {
  const book = new ExcelJS.Workbook(); const a = book.addWorksheet('Equipo'); const b = book.addWorksheet('Otra');
  a.addRow(['serial', 'amount']); a.addRow(['00123', { formula: '1+1', result: 2 }]);
  b.getCell('A1').value = 123; b.getCell('A1').numFmt = '00000';
  const result = await extractIsolated(Buffer.from(await book.xlsx.writeBuffer()), { name: 'test.xlsx' });
  assert.equal(result.tables.length, 2); assert.equal(result.tables[0].cells.find(c => c.cell === 'A2').value, '00123');
  assert.equal(result.tables[1].cells[0].value, '00123'); assert.equal(result.tables[1].cells[0].rawValue, 123);
  assert.ok(result.warnings.includes('CACHED_FORMULA_VALUE'));
});

test('real PDF extraction preserves page references without an OCR substitute', async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText('Serial 00123-AB', { font }); doc.addPage().drawText('Serial 00045-CD', { font });
  const result = await extractIsolated(Buffer.from(await doc.save()), { name: 'invoice.pdf' });
  assert.equal(result.pages.length, 2); assert.match(result.pages[0].text, /00123-AB/);
  assert.ok(result.pages[0].regions.length); assert.equal(result.needsOcr, false);
});

test('real Office XML parts, Markdown, TSV and explicit legacy text encoding', async () => {
  for (const [name, kind, path, body] of [
    ['test.docx', 'wordprocessingml.document', 'word/document.xml', '<w:document xmlns:w="urn:word"><w:t>00123</w:t></w:document>'],
    ['test.pptx', 'presentationml.presentation', 'ppt/presentation.xml', '<p:presentation xmlns:p="urn:p"/>'],
  ]) {
    const zip = new JSZip(); zip.file('[Content_Types].xml', `<Types><Override ContentType="application/vnd.openxmlformats-officedocument.${kind}.main+xml"/></Types>`); zip.file(path, body);
    if (name.endsWith('.pptx')) zip.file('ppt/slides/slide1.xml', '<p:slide xmlns:p="urn:p" xmlns:a="urn:a"><a:t>00123</a:t></p:slide>');
    const result = await extractIsolated(await zip.generateAsync({ type: 'nodebuffer' }), { name });
    assert.match(result.pages[0].text, /00123/);
  }
  const tsv = await extractIsolated(Buffer.from('serial\tmodel\n00123\tDemo'), { name: 'test.tsv' });
  assert.equal(tsv.tables[0].rows[0].values[0], '00123');
  assert.equal((await extractIsolated(Buffer.from('# 00123'), { name: 'test.md' })).format, 'markdown');
  await assert.rejects(extractIsolated(Buffer.from([0x73,0xe9]), { name: 'test.txt' }));
  assert.match((await extractIsolated(Buffer.from([0x73,0xe9]), { name: 'test.txt', encoding: 'windows-1252' })).pages[0].text, /sé/);
});

test('safe ZIP: bounded real extraction, traversal, compression bombs and legacy XLS', async () => {
  const zip = new JSZip(); zip.file('data.csv', 'serial\n00123');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  assert.equal(inspectZip(bytes).entries.length, 1);
  assert.match((await extractIsolated(bytes, { name: 'test.zip' })).pages[0].reference, /data.csv/);
  const bad = new JSZip(); bad.file('../escape.txt', 'bad');
  assert.throws(() => inspectZip(Buffer.from(bytes.map((v, i) => i === 0 ? 0 : v))));
  await assert.rejects(extractIsolated(await bad.generateAsync({ type: 'nodebuffer' }), { name: 'bad.zip' }));
  const bomb = new JSZip(); bomb.file('large.txt', '0'.repeat(1024 * 1024));
  const bombBytes = await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  assert.throws(() => inspectZip(bombBytes));
  const lyingHeader = Buffer.from(bombBytes);
  const central = lyingHeader.indexOf(Buffer.from('504b0102', 'hex'));
  lyingHeader.writeUInt32LE(1024, central + 24);
  assert.throws(() => inspectZip(lyingHeader), { code: 'unsafe_archive' }, 'actual inflated bytes cannot exceed a forged central-directory size');
  await assert.rejects(extractIsolated(Buffer.from('d0cf11e0a1b11ae10000', 'hex'), { name: 'old.xls' }), { code: 'xls_not_supported' });
});
