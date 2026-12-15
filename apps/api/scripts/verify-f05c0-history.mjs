// F05-C0 CP1-V: the units migration over a populated pre-F05-C0 schema. Builds a disposable stack, applies every
// migration EXCEPT 20270217000000, populates it with the OLD Prisma client (generated from the parent commit's
// schema), snapshots every quantity column as text, applies the migration and compares: a quantity of 5 must stay
// exactly 5.000, never 5000. Also exercises the new engine's guards over the historic rows.
//   node apps/api/scripts/verify-f05c0-history.mjs [--keep]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, rm, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStudioStack, command } from '../../../scripts/fixtures/studio/supabase-stack.mjs';

const NEW = '20270217000000_commerce_units_exact_quantities';
// Applied after the populated pre-state: units (CP1), terminal quotas (CP2-B) and Edge delegations (CP3-B).
const LATER = [NEW, '20270218000000_pos_quota_exact_quantities', '20270220000000_edge_delegation_exact_quantities'];
const keep = process.argv.includes('--keep');
const stack = await createStudioStack({ apiImage: 'runly-studio-verify:api-51e005589bad' });
let failed = false;
try {
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: join(stack.directory, 'startup.log') });
  await stack.verifyTarget();
  const url = `postgresql://postgres:${stack.secret.SUPABASE_POSTGRES_PASSWORD}@localhost:${stack.ports.db}/postgres`;
  const env = { ...process.env, DIRECT_URL: url, DATABASE_URL: url };
  const prismaCli = createRequire(resolve('package.json')).resolve('prisma/build/index.js');

  // 1. Previous schema: all migrations but the new one, with the previous schema.prisma.
  const pre = join(stack.directory, 'prisma-pre');
  await rm(pre, { recursive: true, force: true }); await mkdir(join(pre, 'migrations'), { recursive: true });
  for (const name of await readdir(resolve('prisma/migrations'))) if (!LATER.includes(name)) await cp(resolve('prisma/migrations', name), join(pre, 'migrations', name), { recursive: true });
  const oldSchema = execFileSync('git', ['show', '573dc1ef1^:prisma/schema.prisma'], { maxBuffer: 1 << 28 }).toString('utf8');
  const clientDir = resolve('.artifacts/f05c0-old/client');
  await rm(resolve('.artifacts/f05c0-old'), { recursive: true, force: true }); await mkdir(resolve('.artifacts/f05c0-old'), { recursive: true });
  await writeFile(join(pre, 'schema.prisma'), oldSchema);
  const withOutput = oldSchema.replace('provider = "prisma-client-js"', `provider = "prisma-client-js"\n  output = "${clientDir.replace(/\\/g, '/')}"`);
  await writeFile(resolve('.artifacts/f05c0-old/schema.prisma'), withOutput);
  await writeFile(join(pre, 'prisma.config.ts'), `import { defineConfig, env } from "prisma/config";
export default defineConfig({ schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: env("DIRECT_URL") } });
`);
  await command(process.execPath, [prismaCli, 'migrate', 'deploy', '--config', join(pre, 'prisma.config.ts')], { env, log: join(stack.directory, 'migrate-pre.log') });
  await writeFile(resolve('.artifacts/f05c0-old/prisma.config.ts'), `import { defineConfig, env } from "prisma/config";
export default defineConfig({ schema: "schema.prisma", datasource: { url: env("DIRECT_URL") } });
`);
  await command(process.execPath, [prismaCli, 'generate', '--config', resolve('.artifacts/f05c0-old/prisma.config.ts')], { env, log: join(stack.directory, 'generate-old.log') });

  // 2. Populate with the old client.
  const { PrismaClient } = await import(pathToFileURL(join(clientDir, 'index.js')).href);
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const company = await db.company.create({ data: { id: await uuid(), name: 'Historia', slug: 'hist' } });
  const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Operador', email: 'hist@example.test' } });
  const cid = company.id;
  await db.posSettings.create({ data: { companyId: cid, currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: false } });
  const outlet = await db.posOutlet.create({ data: { companyId: cid, name: 'Centro', mode: 'RETAIL' } });
  const terminal = await db.posTerminal.create({ data: { companyId: cid, outletId: outlet.id, name: 'Caja 1' } });
  const terminal2 = await db.posTerminal.create({ data: { companyId: cid, outletId: outlet.id, name: 'Caja 2' } });
  const mk = (name, extra = {}) => db.catalogProduct.create({ data: { id: undefined, companyId: cid, name, slug: name.toLowerCase().replace(/\W+/g, '-'), currency: 'MXN', price: 100, productType: 'SIMPLE', published: false, ...extra } });
  const tracked = await mk('Cafe', { stock: 5, trackStock: true });
  const bulk = await mk('Servicio medio', { stock: 0, trackStock: false });
  const big = await mk('Caja grande', { stock: 2000000, trackStock: true });
  const variantParent = await mk('Playera', { productType: 'VARIABLE', stock: 0, trackStock: true });
  const variant = await db.catalogProductVariant.create({ data: { companyId: cid, productId: variantParent.id, optionValues: { talla: 'M' }, price: 100, stock: 7 } });
  // Branch allocation of 3 of the 5 pieces (projection keeps the aggregate at 5), plus 2 for quotas.
  const unalloc = await db.catalogStockBalance.findFirst({ where: { productId: tracked.id, outletId: null } });
  await db.catalogStockBalance.update({ where: { id: unalloc.id }, data: { quantity: 2 } });
  await db.catalogStockBalance.create({ data: { companyId: cid, productId: tracked.id, outletId: outlet.id, scope: 'OUTLET', quantity: 0 } });
  await db.catalogStockBalance.updateMany({ where: { productId: tracked.id, outletId: outlet.id }, data: { quantity: 3 } });
  const method = await db.posPaymentMethod.create({ data: { companyId: cid, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
  const session = await db.posSession.create({ data: { companyId: cid, outletId: outlet.id, terminalId: terminal.id, openedById: actor.id } });
  const order = await db.posOrder.create({ data: { companyId: cid, outletId: outlet.id, orderNumber: 1, createdById: actor.id, sessionId: session.id, status: 'PAID' } });
  const line = await db.posOrderLine.create({ data: { orderId: order.id, productId: tracked.id, productName: 'Cafe', quantity: 2, unitPrice: 100, discountAmount: 10, taxRate: 16, taxAmount: 30.4, totalAmount: 220.4, returnedQuantity: 1 } });
  const half = await db.posOrderLine.create({ data: { orderId: order.id, productId: bulk.id, productName: 'Servicio medio', quantity: 0.5, unitPrice: 100, taxRate: 16, taxAmount: 8, totalAmount: 58 } });
  const payment = await db.posPayment.create({ data: { companyId: cid, orderId: order.id, paymentMethodId: method.id, amount: 278.4, createdById: actor.id, sessionId: session.id } });
  await db.catalogStockMovement.create({ data: { companyId: cid, productId: tracked.id, outletId: outlet.id, quantityDelta: -2, sourceType: 'POS_SALE', sourceId: order.id, sourceLineId: line.id, operationKey: `sale:${order.id}:${line.id}`, balanceApplied: true, reason: 'Venta' } });
  await db.catalogStockMovement.create({ data: { companyId: cid, productId: tracked.id, outletId: outlet.id, quantityDelta: 1, sourceType: 'POS_REFUND', operationKey: 'refund:hist:1', balanceApplied: true, reason: 'Devolucion' } });
  const refund = await db.posRefund.create({ data: { companyId: cid, orderId: order.id, sessionId: session.id, amount: 110.2, currency: 'MXN', reason: 'Prueba', createdById: actor.id } });
  await db.posRefundLine.create({ data: { refundId: refund.id, orderLineId: line.id, quantity: 1, amount: 110.2, subtotalAmount: 95, taxAmount: 15.2, restock: true } });
  await db.posTerminalStockQuota.create({ data: { companyId: cid, outletId: outlet.id, terminalId: terminal.id, productId: tracked.id, assigned: 2, consumed: 1 } });
  await db.posTerminalStockQuota.create({ data: { companyId: cid, outletId: outlet.id, terminalId: terminal2.id, productId: tracked.id, assigned: 0, consumed: 0 } });
  const edge = await db.edgeInstallation.create({ data: { companyId: cid, outletId: outlet.id, name: 'Edge', createdBy: actor.id, edgeId: await uuid() } });
  const dlg = await db.edgeStockDelegation.create({ data: { companyId: cid, outletId: outlet.id, edgeId: edge.edgeId, productId: tracked.id, assigned: 9, consumed: 4, returned: 1, released: 2, releaseRequested: 1, version: 7 } });
  await db.edgeStockDelegation.create({ data: { companyId: cid, outletId: outlet.id, edgeId: edge.edgeId, productId: big.id, assigned: 1500000, consumed: 12345 } });
  for (const [kind, delta] of [['ASSIGN', 9], ['CONSUMED', 4], ['RETURNED', 1], ['RELEASED', 2], ['RELEASE_REQUEST', 1]]) await db.edgeStockDelegationEvent.create({ data: { companyId: cid, delegationId: dlg.id, requestId: await uuid(), kind, delta } });
  await db.edgeAppliedStock.create({ data: { delegationId: dlg.id, productId: tracked.id, appliedAssigned: 9 } });
  await db.edgeStockRelease.create({ data: { requestId: await uuid(), delegationId: dlg.id, quantity: 2, state: 'ACKED' } });
  await db.edgeStockRelease.create({ data: { requestId: await uuid(), delegationId: dlg.id, quantity: 1, state: 'PENDING' } });
  // A second company and outlet with its own Edge: nothing of it may change meaning.
  const company2 = await db.company.create({ data: { id: await uuid(), name: 'Otra', slug: 'otra-hist' } });
  const outlet2 = await db.posOutlet.create({ data: { companyId: company2.id, name: 'Norte', mode: 'RETAIL' } });
  const edge2 = await db.edgeInstallation.create({ data: { companyId: company2.id, outletId: outlet2.id, name: 'Edge 2', createdBy: actor.id, edgeId: await uuid() } });
  const p2 = await db.catalogProduct.create({ data: { companyId: company2.id, name: 'Otro', slug: 'otro-hist', currency: 'MXN', price: 10, productType: 'SIMPLE', published: false, stock: 3, trackStock: true } });
  await db.edgeStockDelegation.create({ data: { companyId: company2.id, outletId: outlet2.id, edgeId: edge2.edgeId, productId: p2.id, assigned: 3, consumed: 3 } });
  const template = await db.posReceiptTemplate.create({ data: { companyId: cid, name: 'Clasica', documentType: 'SALE', draftBody: { blocks: [] } } }).catch((e) => { console.warn('template skipped:', e.message.split('\n').pop()); return null; });
  await db.$disconnect();

  const q = (sql) => stack.pool.query(sql).then((r) => r.rows);
  const SNAP = {
    product: 'SELECT id, stock::text AS v FROM catalog_product ORDER BY id',
    variant: 'SELECT id, stock::text AS v FROM catalog_product_variant ORDER BY id',
    balance: 'SELECT id, quantity::text AS v FROM catalog_stock_balance ORDER BY id',
    movement: 'SELECT id, quantity_delta::text AS v FROM catalog_stock_movement ORDER BY id',
    line: 'SELECT id, quantity::text AS v, returned_quantity::text AS r, total_amount::text AS t FROM pos_order_line ORDER BY id',
    refundLine: 'SELECT id, quantity::text AS v, amount::text AS t FROM pos_refund_line ORDER BY id',
    quota: 'SELECT id, assigned, consumed FROM pos_terminal_stock_quota ORDER BY id',
    delegation: 'SELECT id, assigned, consumed, returned, released, release_requested FROM edge_stock_delegation ORDER BY id',
    delegationIdentity: 'SELECT id, company_id::text AS c, edge_id::text AS e, product_id::text AS p, status AS s, version::text AS ver FROM edge_stock_delegation ORDER BY id',
    delegationEvent: 'SELECT id, kind, delta FROM edge_stock_delegation_event ORDER BY id',
    appliedStock: 'SELECT delegation_id::text AS id, applied_assigned FROM edge_applied_stock ORDER BY delegation_id',
    stockRelease: 'SELECT id, state, quantity FROM edge_stock_release ORDER BY id',
  };
  const before = {}; for (const [k, sql] of Object.entries(SNAP)) before[k] = await q(sql);
  assert.ok(before.product.length >= 4 && before.line.length === 2 && before.refundLine.length === 1);

  // 2b. A migration interrupted halfway rolls back whole: the historic columns keep their type and values.
  const delegationSql = await readFile(resolve('prisma/migrations/20270220000000_edge_delegation_exact_quantities/migration.sql'), 'utf8');
  // The earlier migrations are not applied yet in this pre-state, so only the 0220 statements that do not need them are replayed up to a forced failure.
  const interrupted = delegationSql.split('\n').filter((l) => !/^(BEGIN|COMMIT);/.test(l)).join('\n');
  const cut = interrupted.slice(0, interrupted.indexOf('-- The whole-unit refusal'));
  await assert.rejects(q(`BEGIN; ${cut} SELECT 1/0; COMMIT;`), /division by zero/);
  await stack.pool.query('ROLLBACK').catch(() => {});
  assert.deepEqual((await q(`SELECT data_type FROM information_schema.columns WHERE table_name='edge_stock_delegation' AND column_name='assigned'`)), [{ data_type: 'integer' }], 'interrupted migration left a half-converted table');
  assert.deepEqual(await q(SNAP.delegation), before.delegation, 'interrupted migration changed delegation values');

  // 3. Apply the migration.
  await command(process.execPath, [prismaCli, 'migrate', 'deploy'], { env, log: join(stack.directory, 'migrate-new.log') });

  // 4. Same quantities, scale 3, nothing multiplied.
  const norm = (v) => (Number(v)).toFixed(3);
  for (const [k, sql] of Object.entries(SNAP)) {
    const after = await q(sql);
    assert.equal(after.length, before[k].length, `${k}: row count`);
    after.forEach((row, i) => {
      assert.equal(row.id, before[k][i].id);
      for (const f of Object.keys(row).filter((x) => x !== 'id')) {
        if (k === 'delegationIdentity' || f === 'kind' || f === 'state') assert.equal(row[f], before[k][i][f], `${k}.${f} identity unchanged`);
        else if (f === 't') assert.equal(row[f], before[k][i][f], `${k}.${f} money`);
        else assert.equal(row[f], norm(before[k][i][f]), `${k}.${f} ${before[k][i][f]} -> ${row[f]}`);
      }
    });
  }
  const five = (await q(`SELECT stock::text AS v FROM catalog_product WHERE name='Cafe'`))[0].v;
  assert.equal(five, '5.000');
  assert.equal((await q(`SELECT quantity::text AS v FROM pos_order_line WHERE product_name='Servicio medio'`))[0].v, '0.500');
  assert.equal((await q(`SELECT stock::text AS v FROM catalog_product WHERE name='Caja grande'`))[0].v, '2000000.000');
  // Every historic row defaults to PIECE / min 1 / step 1 and every sale line carries the PIECE snapshot.
  assert.deepEqual((await q(`SELECT DISTINCT quantity_unit, quantity_min::text AS mn, quantity_step::text AS st FROM catalog_product`)), [{ quantity_unit: 'PIECE', mn: '1.000', st: '1.000' }]);
  assert.deepEqual((await q(`SELECT DISTINCT quantity_unit FROM pos_order_line`)), [{ quantity_unit: 'PIECE' }]);
  // Aggregate still equals the ledger sum for every item.
  assert.equal((await q(`SELECT count(*)::int AS n FROM catalog_product p WHERE p.stock <> COALESCE((SELECT sum(quantity) FROM catalog_stock_balance b WHERE b.product_id=p.id AND b.variant_id IS NULL),0)`))[0].n, 0);

  // 5. The new schema still enforces its rules over the historic rows.
  await assert.rejects(q(`UPDATE catalog_product SET quantity_unit='KG', quantity_min=0.05, quantity_step=0.01 WHERE name='Cafe'`), /commerce_unit_locked/);
  await q(`UPDATE catalog_product SET quantity_unit='KG', quantity_min=0.05, quantity_step=0.01 WHERE name='Servicio medio' AND false`);
  await assert.rejects(q(`UPDATE catalog_stock_balance SET quantity=1.5 WHERE product_id='${tracked.id}' AND outlet_id IS NULL`), /commerce_piece_requires_whole_quantity/);
  // Delegations: 9 stays 9.000, held 9-4-2+1 = 4.000, identities/versions/events/applied/release rows identical, second company untouched.
  const dl = (await q(`SELECT assigned::text a, consumed::text c, returned::text r, released::text l, release_requested::text q, version FROM edge_stock_delegation WHERE assigned = 9`))[0];
  assert.deepEqual(dl, { a: '9.000', c: '4.000', r: '1.000', l: '2.000', q: '1.000', version: 7 });
  assert.equal((await q(`SELECT sum(assigned - released - consumed + returned)::text AS h FROM edge_stock_delegation`))[0].h, String(4 + (1500000 - 12345) + 0) + '.000');
  assert.equal((await q(`SELECT count(*)::int n FROM edge_stock_delegation WHERE company_id <> '${cid}'`))[0].n, 1);
  // The delegation guard: a piece never holds a fraction; a measured item may.
  await assert.rejects(q(`UPDATE edge_stock_delegation SET consumed = consumed + 0.5 WHERE assigned = 9`), /commerce_piece_requires_whole_quantity/);
  console.log('HISTORY OK: %d tables compared, 5 pieces stay 5.000', Object.keys(SNAP).length);
} catch (error) {
  failed = true; console.error(error.stack ?? error.message);
} finally {
  if (!keep) await stack.close().catch((e) => console.error('cleanup', e.message));
}
process.exit(failed ? 1 : 0);
