import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFilesService } from '../files-service.js';

test('file search ORs comma separated terms', async () => {
  const queries = [];
  const prisma = {
    $queryRaw: async (sql, ...values) => { queries.push(values); return []; },
    $transaction: async promises => Promise.all(promises),
    fileAsset: { count: async () => 0, findMany: async () => [] },
  };
  const service = createFilesService({ prisma, supabaseAdmin: {} });
  await service.list({ activeContext: { companyId: 'c', profileId: 'o', isAdmin: true }, query: { q: 'AB1, CD2 ,, ab1' }, includeSignedUrls: false });
  assert.deepEqual(queries[0][1], ['%ab1%', '%cd2%']);
});

test('file search binds company and escaped text once without truncating 10,000 matches', async () => {
  const ids = Array.from({ length: 10000 }, (_, i) => ({ id: `file-${i}` }));
  const queries = [], reads = [];
  const prisma = {
    $queryRaw: async (sql, ...values) => { queries.push({ sql: sql.join('?'), values }); return ids; },
    $transaction: async promises => Promise.all(promises),
    fileAsset: {
      count: async args => { reads.push(args); return 10000; },
      findMany: async args => { reads.push(args); return []; },
    },
  };
  const service = createFilesService({ prisma, supabaseAdmin: {} });
  const result = await service.list({ activeContext: { companyId: 'company-a', profileId: 'owner', isAdmin: true }, query: { q: 'Café_50%', page: 200, pageSize: 50 }, includeSignedUrls: false });
  assert.equal(queries.length, 1);
  assert.equal(queries[0].values[0], 'company-a');
  assert.deepEqual(queries[0].values.slice(1), Array(4).fill(['%cafe\\_50\\%%']));
  assert.ok(!queries[0].sql.includes('Café'));
  for (const read of reads) {
    assert.equal(read.where.entityId, 'company-a');
    assert.deepEqual(read.where.AND.at(-1).id.in, ids.map(row => row.id));
  }
  assert.equal(reads[1].skip, 9950);
  assert.equal(result.pagination.total, 10000);
});
