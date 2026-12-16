import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createCatalogPriceRules } from '../catalog-price-rules.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

describe('F05-C price rules (central)', { skip: !url }, () => {
  let db, svc, co, a, b, other;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); svc = createCatalogPriceRules({ prisma: db });
    const mk = async (slug) => db.company.create({ data: { id: await uuid(), name: slug, slug: `${slug}-${Date.now()}` } });
    co = await mk('pr'); other = await mk('pr-other');
    const prod = async (c, sku, price, brand) => db.catalogProduct.create({ data: { id: await uuid(), companyId: c.id, name: sku, slug: sku + c.id, sku, price, currency: 'MXN', brand } });
    a = await prod(co, 'A', 10, 'Acme'); b = await prod(co, 'B', 20);
  });
  after(async () => { await db?.$disconnect(); });

  it('versions the rule set on every change and isolates companies', async () => {
    assert.equal((await svc.list(co.id)).ruleSetVersion, 1);
    const r = await svc.save(co.id, null, null, { kind: 'BUY_PAY', name: '2x1 A', buy: 2, pay: 1, target: { productIds: [a.id] } });
    assert.equal(r.ruleSetVersion, 2);
    assert.equal((await svc.list(other.id)).rules.length, 0);
    const p = await svc.preview(co.id, { lines: [{ productId: a.id, quantity: '5' }] });
    assert.equal(p.ruleSetVersion, 2);
    assert.equal(p.lines[0].discountAmount, '20.00'); // 2 free of 5 at 10.00
    assert.deepEqual(p.lines[0].appliedRuleIds, [r.id]);
    assert.equal((await svc.preview(co.id, { lines: [{ productId: b.id, quantity: '5' }] })).lines[0].discountAmount, '0.00'); // other product
  });
  it('bundle, schedule and deactivation', async () => {
    const k = await svc.save(co.id, null, null, { kind: 'BUNDLE', name: 'Combo', bundlePrice: '25.00', components: [{ productId: a.id, quantity: '1' }, { productId: b.id, quantity: '1' }] });
    const p = await svc.preview(co.id, { lines: [{ productId: a.id, quantity: '1' }, { productId: b.id, quantity: '1' }] });
    assert.deepEqual(p.lines.map((l) => l.discountAmount), ['1.67', '3.33']);
    await svc.save(co.id, null, k.id, { kind: 'BUNDLE', name: 'Combo', active: false, bundlePrice: '25.00', components: [{ productId: a.id, quantity: '1' }, { productId: b.id, quantity: '1' }] });
    assert.equal((await svc.preview(co.id, { lines: [{ productId: a.id, quantity: '1' }, { productId: b.id, quantity: '1' }] })).lines[0].discountAmount, '0.00');
    const old = await svc.save(co.id, null, null, { kind: 'PERCENT', name: 'Pasada', percent: '50', validFrom: '2020-01-01T00:00:00Z', validTo: '2020-02-01T00:00:00Z' });
    assert.equal((await svc.preview(co.id, { lines: [{ productId: b.id, quantity: '1' }] })).lines[0].discountAmount, '0.00');
    const v = (await svc.remove(co.id, old.id)).ruleSetVersion;
    assert.ok(v > old.ruleSetVersion);
  });
  it('rejects invalid rules and foreign rule ids', async () => {
    await assert.rejects(svc.save(co.id, null, null, { kind: 'PERCENT', name: 'x', percent: '101' }), /./);
    await assert.rejects(svc.save(co.id, null, null, { kind: 'BUY_PAY', name: 'x', buy: 2, pay: 2 }), /pay/);
    await assert.rejects(svc.save(co.id, null, null, { kind: 'PRICE', name: 'x', unitPrice: '1.001' }), /./);
    await assert.rejects(svc.save(co.id, null, null, { kind: 'PERCENT', name: 'x', percent: '5', validFrom: '2026-02-01T00:00:00Z', validTo: '2026-01-01T00:00:00Z' }), /vigencia/);
    const mine = await svc.save(co.id, null, null, { kind: 'AMOUNT', name: 'z', amount: '1.00' });
    await assert.rejects(svc.save(other.id, null, mine.id, { kind: 'AMOUNT', name: 'z', amount: '1.00' }), { code: 'NOT_FOUND' });
    await assert.rejects(svc.remove(other.id, mine.id), { code: 'NOT_FOUND' });
    await assert.rejects(svc.preview(other.id, { lines: [{ productId: a.id, quantity: '1' }] }), { code: 'NOT_FOUND' });
    await assert.rejects(svc.preview(co.id, { lines: [{ productId: a.id, quantity: '0' }] }), /Cantidad/);
  });
  it('verifies an offline sale against the exact rule-set version, never today\'s rules', async () => {
    const c2 = await db.company.create({ data: { id: await uuid(), name: 'v', slug: `v-${Date.now()}` } });
    const pa = await db.catalogProduct.create({ data: { id: await uuid(), companyId: c2.id, name: 'P', slug: 'p' + c2.id, sku: 'P', price: 33.33, currency: 'MXN' } });
    const r = await svc.save(c2.id, null, null, { kind: 'BUY_PAY', name: '2x1', buy: 2, pay: 1, target: { productIds: [pa.id] } });
    const line = (ruleDiscount) => ({ quantity: '3.000', ruleDiscount, snapshot: { productId: pa.id, unitPrice: '33.33' }, pricing: { ruleSetVersion: r.ruleSetVersion, appliedRuleIds: [r.id], at: '2026-12-16T12:00:00Z' } });
    assert.equal(await svc.verifySale(db, c2.id, null, [line('33.33')]), null);
    assert.match(await svc.verifySale(db, c2.id, null, [line('40.00')]), /no coincide/);
    // the rules change afterwards: the old sale still verifies against its own version
    await svc.remove(c2.id, r.id);
    assert.equal(await svc.verifySale(db, c2.id, null, [line('33.33')]), null);
    assert.match(await svc.verifySale(db, c2.id, null, [{ ...line('33.33'), pricing: { ...line().pricing, ruleSetVersion: 99 } }]), /no existe/);
    assert.match(await svc.verifySale(db, c2.id, null, [{ quantity: '1.000', ruleDiscount: '5.00', snapshot: { productId: pa.id, unitPrice: '33.33' } }]), /sin versión/);
    assert.equal(await svc.verifySale(db, c2.id, null, [{ quantity: '1.000', ruleDiscount: '0.00', snapshot: { productId: pa.id, unitPrice: '33.33' } }]), null);
  });
  it('central order lines: the rule discount stacks on a manual one and disappears with the rule', async () => {
    const c3 = await db.company.create({ data: { id: await uuid(), name: 'o', slug: `o-${Date.now()}` } });
    const pa = await db.catalogProduct.create({ data: { id: await uuid(), companyId: c3.id, name: 'P', slug: 'p' + c3.id, sku: 'P', price: 10, currency: 'MXN' } });
    const r = await svc.save(c3.id, null, null, { kind: 'BUY_PAY', name: '2x1', buy: 2, pay: 1 });
    const line = { id: 'l1', productId: pa.id, quantity: '5.000', unitPrice: '10.00', discountAmount: '3.00', pricing: null };
    const [c] = await svc.repriceLines(db, c3.id, null, [line]);
    assert.equal(c.discountAmount, '23.00'); // 3.00 manual + 2 free units
    assert.equal(c.pricing.ruleDiscount, '20.00');
    assert.deepEqual(c.pricing.appliedRuleIds, [r.id]);
    // unchanged line: nothing to write; quantity change re-evaluates but keeps the manual 3.00
    assert.deepEqual(await svc.repriceLines(db, c3.id, null, [{ ...line, discountAmount: c.discountAmount, pricing: c.pricing }]), []);
    const [c2] = await svc.repriceLines(db, c3.id, null, [{ ...line, quantity: '2.000', discountAmount: c.discountAmount, pricing: c.pricing }]);
    assert.equal(c2.discountAmount, '13.00'); // 3.00 manual + 1 free unit
    await svc.remove(c3.id, r.id);
    const [c3r] = await svc.repriceLines(db, c3.id, null, [{ ...line, discountAmount: c.discountAmount, pricing: c.pricing }]);
    assert.equal(c3r.discountAmount, '3.00'); // only the manual discount remains
    assert.equal(c3r.pricing, null);
  });
});
