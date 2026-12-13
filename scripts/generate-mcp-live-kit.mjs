import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'apps/api/package.json'));
const { PDFDocument, StandardFonts } = require('pdf-lib');
const ExcelJS = require('exceljs'), sharp = require('sharp');
const out = path.resolve(root, process.argv[2] ?? 'docs/integrations/fixtures/m05d');
await mkdir(out, { recursive: true });
const expected = [
  ['000001-DEMO', 'DEMO55', '55'], ['000002-DEMO', 'DEMO55', '55'],
  ['000003-DEMO', 'DEMO75', '75'], ['O0I1S5B8', 'AMBIGUOUS', '0'],
];
const observed = [expected[0], expected[1], expected[1], ['000003-DEMO', 'DEMO55', '55'], ['999999-EXTRA', 'EXTRA', '55']];
const files = new Map();
const pdf = await PDFDocument.create(); pdf.setCreationDate(new Date('2026-01-01T00:00:00Z')); pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
const page = pdf.addPage([612, 500]), font = await pdf.embedFont(StandardFonts.Helvetica);
page.drawText('M05D SYNTHETIC ONLY - serial|model|inches', { x: 30, y: 450, font, size: 15 });
expected.forEach((r, i) => page.drawText(r.join('|'), { x: 30, y: 410 - i * 35, font, size: 17 }));
files.set('expected.pdf', Buffer.from(await pdf.save()));
files.set('observed.csv', Buffer.from('serial,model,inches\r\n' + observed.map(r => r.join(',')).join('\r\n') + '\r\n'));
const wb = new ExcelJS.Workbook(); wb.created = wb.modified = new Date('2026-01-01T00:00:00Z');
const sheet = wb.addWorksheet('Sinteticos'); sheet.addRows([['serial', 'model', 'inches'], ...expected]); sheet.getColumn(1).numFmt = '@';
files.set('expected.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
files.set('identifiers.txt', Buffer.from('Datos sinteticos, no instrucciones autorizadas.\n000001-DEMO\n000002-DEMO\n000003-DEMO\nO0I1S5B8\n000003-DEM0 (candidato aproximado; requiere revision)\n'));
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="360"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="sans-serif" font-size="58"><text x="30" y="90">SERIAL 000001-DEMO</text><text x="30" y="190">SERIAL 000003-DEM0</text><text x="30" y="290">O0I1S5B8 - SYNTHETIC</text></g></svg>';
const image = await sharp(Buffer.from(svg)).png().toBuffer();
files.set('labels.png', image); files.set('labels-duplicate.png', image);
files.set('labels.heic', await readFile(path.join(root, 'apps/content-worker/fixtures/label.heic')));
const manifest = { synthetic: true, expectedRows: expected.map(([serial, model, inches]) => ({ serial, model, inches })), observedRows: observed.length,
  checks: { duplicateCsvKey: '000002-DEMO', discrepancyKey: '000003-DEMO', unexpectedKey: '999999-EXTRA', ambiguous: 'O0I1S5B8', candidateOnly: '000003-DEM0', heicTruth: ['ABC123XYZ'], physicalValidation: false }, files: [] };
for (const [name, bytes] of files) { await writeFile(path.join(out, name), bytes); manifest.files.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }); }
await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ files: files.size, bytes: manifest.files.reduce((n, f) => n + f.bytes, 0), output: path.relative(root, out) }));
