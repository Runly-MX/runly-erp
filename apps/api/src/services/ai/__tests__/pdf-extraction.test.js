import test from 'node:test';
import assert from 'node:assert/strict';
import { readDocument } from '../attachment-reader.js';
import { documentKind, layoutPage, pageStatus } from '../pdf-layout.js';
import * as corpus from './pdf-corpus.js';

const full = { maxPages: 100, maxChars: 1_000_000 };
const read = (buffer, opts = full) => readDocument(buffer, 'pdf', opts);
// Share of the expected lines that appear in the text in the expected relative order.
function orderScore(text, expected) {
  let from = 0; let hit = 0;
  for (const line of expected) { const at = text.indexOf(line, from); if (at >= 0) { hit += 1; from = at + line.length; } }
  return hit / expected.length;
}

test('digital PDF keeps lines, page reference and leading zeros', async () => {
  const out = await read(await corpus.digital());
  assert.equal(out.docKind, 'digital');
  assert.match(out.pages[0].text, /Informe de inventario\n/);
  assert.match(out.pages[0].text, /00123456/);
  assert.match(out.text, /^Página 1: /);
});

test('two interleaved columns are read left column first', async () => {
  const out = await read(await corpus.twoColumns());
  const text = out.pages[0].text;
  assert.equal(out.pages[0].columns, 2);
  assert.equal(orderScore(text, [...corpus.LEFT, ...corpus.RIGHT]), 1);
  assert.ok(text.indexOf('Politica de activos') < text.indexOf('Izquierda 1'), 'the title (full width) comes first');
});

test('a table drawn column by column is rebuilt as rows', async () => {
  const out = await read(await corpus.table());
  const [t] = out.pages[0].tables;
  assert.ok(t, 'table detected');
  assert.deepEqual(t.rows, corpus.TABLE);
  assert.equal(t.approximate, true);
  assert.match(out.pages[0].text, /Laptop 2 \| SN00177 \| Sistemas \| Activo/);
});

test('sideways text is kept apart from the horizontal text', async () => {
  const out = await read(await corpus.rotated());
  assert.match(out.pages[0].text, /^Texto horizontal normal de la pagina/);
  assert.match(out.pages[0].text, /\[Texto girado\]\nMarca lateral girada confidencial/);
});

test('scanned and mixed PDFs are classified and never invent text', async () => {
  const scanned = await read(await corpus.scanned());
  assert.equal(scanned.docKind, 'scanned');
  assert.equal(scanned.empty, true);
  const mixed = await read(await corpus.mixed());
  assert.equal(mixed.docKind, 'mixed');
  assert.deepEqual(mixed.pages.map((p) => p.status), ['ok', 'empty']);
});

test('embedded special fonts keep accents and punctuation', async () => {
  const out = await read(await corpus.specialFont());
  assert.match(out.pages[0].text, /Acta numero 00123 Ñandú — año 2026 «prueba»/);
});

test('limits are explicit: pages and characters report truncation', async () => {
  const buffer = await corpus.longDocument(25);
  const legacy = await read(buffer, { maxPages: 20, maxChars: 12000 });
  assert.equal(legacy.totalPages, 25);
  assert.equal(legacy.pagesRead, 20);
  assert.equal(legacy.truncated, true);
  const all = await read(buffer);
  assert.equal(all.pagesRead, 25);
  assert.equal(all.truncated, false);
  assert.match(all.pages.at(-1).text, /pagina 25/);
  const capped = await read(buffer, { maxPages: 100, maxChars: 300 });
  assert.equal(capped.truncated, true);
  assert.ok(capped.text.length <= 300, 'the MirAI-sized text keeps its cap');
});

test('layout helpers: status and document kind', () => {
  assert.deepEqual([0, 10, 80].map(pageStatus), ['empty', 'low', 'ok']);
  assert.equal(documentKind(['ok', 'ok']), 'digital');
  assert.equal(documentKind(['empty', 'low']), 'scanned');
  assert.equal(documentKind(['ok', 'low']), 'mixed');
  assert.equal(layoutPage([]).text, '');
});

test('Home inspect: a PDF reports pages, kind and an explicit page limit', async () => {
  const { inspectAttachment } = await import('../../home-query/attachments.js');
  const two = await inspectAttachment({ buffer: await corpus.twoColumns(), name: 'politica.pdf' });
  assert.equal(two.docKind, 'digital');
  assert.equal(two.pageCount, 1);
  assert.equal(two.pages[0].columns, 2);
  const long = await inspectAttachment({ buffer: await corpus.longDocument(120), name: 'largo.pdf' });
  assert.equal(long.pageCount, 120);
  assert.equal(long.pagesRead, 100);
  assert.equal(long.truncated, true);
  const scan = await inspectAttachment({ buffer: await corpus.scanned(), name: 'acta.pdf' });
  assert.equal(scan.scanned, true);
  assert.equal(scan.docKind, 'scanned');
});
