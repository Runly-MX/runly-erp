import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileSearch } from '../../services/intelligence/file-search.js';

function fixture() {
  let visible = ['a', 'b'], revision = 1;
  const jobs = [{ fileId: 'a', state: 'done', published: 'publication' }, { fileId: 'b', state: 'pending', published: null }];
  const queried = [];
  const prisma = {
    fileAsset: { findMany: async () => visible.map(id => ({ id, contentRevision: revision, folderId: 'folder', mimeType: 'image/png', originalName: `${id}.png`, updatedAt: 'stable' })) },
    $queryRaw: async (strings, ...values) => {
      const sql = strings.join('?'); queried.push({ sql, values });
      assert.deepEqual(values[0], visible, 'only authorized file IDs may reach content SQL');
      assert.match(sql, /j\.company_id=f\.entity_id/);
      if (sql.includes('count(*) OVER')) return [{ fileId: 'a', unit: 1, reference: 'Imagen 1', source: 'ocr', text: '00123-AB', codes: [], bytes: 8n, allPages: 1 }];
      return structuredClone(jobs.filter(j => visible.includes(j.fileId)));
    },
  };
  const service = createFileSearch({ prisma, discovery: { where: async () => ({ entityId: 'authorized-company', AND: [] }) }, content: { effective: async () => ({ searchEnabled: true }) } });
  const input = { scope: { folderId: 'folder', evidenceClass: 'image' }, searchIn: 'content', contentSources: ['ocr', 'codes'], match: 'exact', rules: {}, combine: 'OR', order: 'input' };
  return { service, input, ctx: { scope: { companyId: 'authorized-company' } }, queried, jobs, setVisible: v => { visible = v; }, setRevision: v => { revision = v; } };
}

test('coverage distinguishes no match in processed sources from pending evidence; snapshots invalidate on ACL/revision', async () => {
  const f = fixture();
  const result = await f.service.search(f.ctx, f.input, ['00123-AB', '00045-CD']);
  assert.equal(result.coverage.authorizedFilesEnumerated, 2);
  assert.equal(result.coverage.states.pending, 1);
  assert.equal(result.coverage.exhaustive, false);
  assert.equal(result.rows[0].matches[0].matchType, 'exact');
  assert.equal(result.rows[1].status, 'unverifiable');
  const retained = JSON.parse(JSON.stringify(result.snapshot));
  retained.cohortJobs = retained.cohortJobs.map(j => ({ state: j.state, published: j.published, fileId: j.fileId }));
  await f.service.revalidate(f.ctx, retained); // jsonb may reorder object keys.
  assert.ok(f.queried.every(q => !/count\(\*\).*WHERE company_id/.test(q.sql)), 'no company-wide pending aggregate');
  f.setVisible(['a']);
  await assert.rejects(f.service.revalidate(f.ctx, result.snapshot), { code: 'source_changed' });
  f.setVisible(['a', 'b', 'new-file']);
  await assert.rejects(f.service.revalidate(f.ctx, result.snapshot), { code: 'source_changed' });
  f.setVisible(['a', 'b']); f.setRevision(2);
  await assert.rejects(f.service.revalidate(f.ctx, result.snapshot), { code: 'source_changed' });
});

test('a fully processed bounded scope may report no match, while partial text/range never claims exhaustion', async () => {
  const f = fixture(); f.jobs[1].state = 'empty';
  const result = await f.service.search(f.ctx, f.input, ['missing']);
  assert.equal(result.coverage.exhaustive, true);
  assert.equal(result.rows[0].status, 'no_match_in_processed_sources');
  f.jobs[0].state = 'partial';
  const partial = await f.service.search(f.ctx, f.input, ['missing']);
  assert.equal(partial.coverage.exhaustive, false);
  assert.equal(partial.rows[0].status, 'unverifiable');
});
