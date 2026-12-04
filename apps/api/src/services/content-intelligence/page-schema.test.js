import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageSchema } from './service.js';

const page = () => ({ unit: 1, source: 'ocr', reference: 'Imagen', text: 'N: 7',
  words: [{ text: 'N:', x: 10, y: 10, width: 20, height: 20, confidence: 90, line: 0 },
    { text: '7', x: 40, y: 10, width: 10, height: 20, confidence: 90, line: 0 }],
  engine: { version: 'runly-neural-3', pipelineVersion: 'neural-photo-1', model: 'ppocr-v4-det+latin-v5-rec',
    languages: 'spa+eng', canvas: { width: 100, height: 100, coordinateSpace: 'exif-oriented-image' } } });

test('neural publication keeps short characters and requires the same text and words', () => {
  assert.equal(pageSchema.parse(page()).words[1].text, '7');
  assert.throws(() => pageSchema.parse({ ...page(), text: 'N: 8' }), /mismo resultado/);
  const missingLine = page(); delete missingLine.words[1].line;
  assert.throws(() => pageSchema.parse(missingLine), /requiere texto y línea/);
});

test('neural publication rejects word and code geometry beyond the original canvas', () => {
  const outside = page(); outside.words[1].width = 100;
  assert.throws(() => pageSchema.parse(outside), /lienzo original/);
  const code = page(); code.codes = [{ value: 'A7', format: 'QR Code', x: 5, y: 5, width: 10, height: 10,
    polygon: [5, 5, 101, 5, 15, 15, 5, 15] }];
  assert.throws(() => pageSchema.parse(code), /lienzo original/);
});

test('legacy stored results and direct digital extraction remain compatible', () => {
  assert.equal(pageSchema.parse({ ...page(), text: 'Texto digital', words: [], source: 'digital' }).text, 'Texto digital');
  const legacy = page(); legacy.engine.model = 'tessdata_fast'; delete legacy.words[0].line;
  assert.equal(pageSchema.parse(legacy).words.length, 2);
});
