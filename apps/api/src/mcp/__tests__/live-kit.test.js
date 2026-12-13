import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extractIsolated } from '../../services/intelligence/extraction.js';

test('downloadable synthetic kit: real formats, hashes, zeroes, discrepancy and identical photo bytes', async () => {
  const root = new URL('../../../../../docs/integrations/fixtures/m05d/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const documents = {};
  for (const file of manifest.files) {
    const bytes = await readFile(new URL(file.name, root));
    assert.equal(bytes.length, file.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    documents[file.name] = await extractIsolated(bytes, { name: file.name });
  }
  assert.match(documents['expected.pdf'].pages.map(p => p.text).join(' '), /000001-DEMO/);
  assert.equal(documents['observed.csv'].tables[0].rows[0].values[0], '000001-DEMO');
  assert.equal(documents['expected.xlsx'].tables[0].cells.find(c => c.cell === 'A2').value, '000001-DEMO');
  assert.ok(documents['labels.heic'].needsOcr); assert.ok(documents['labels.png'].needsOcr);
  assert.equal(manifest.files.find(f => f.name === 'labels.png').sha256, manifest.files.find(f => f.name === 'labels-duplicate.png').sha256);
  assert.equal(manifest.checks.physicalValidation, false);
});
