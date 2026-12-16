// F02-D: receipt profile against real PostgreSQL carrying the REAL migration (scripts/test-pos-commercial-postgres.mjs).
// Versioning, PNG validation, audit, device view, and "a document keeps the profile it was issued with". Synthetic data.
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosReceiptProfileService, validateLogoPng } from '../pos-receipt-profile-service.js';
import { createPosReceiptDocuments } from '../pos-receipt-documents.js';
import { createPosReceiptTemplateService } from '../pos-receipt-template-service.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

const chunk = (type, data) => { const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
function png(w, h, extra = []) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 1; ihdr[9] = 0;
  const raw = Buffer.alloc((Math.ceil(w / 8) + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('PNG logo validation (no database)', () => {
  it('accepts a plain 1-bit PNG and refuses text chunks, oversize, trailing data and non-PNG', () => {
    assert.match(validateLogoPng(png(64, 32)).sha256, /^[0-9a-f]{64}$/);
    const bad = (b, re) => assert.throws(() => validateLogoPng(b), re);
    bad(png(64, 32, [chunk('tEXt', Buffer.from('Comment\0<script>'))]), /metadatos/);
    bad(png(600, 10), /576/);
    bad(Buffer.concat([png(8, 8), Buffer.from('MZ')]), /adicionales/);
    bad(Buffer.from('GIF89a'.padEnd(64, 'x')), /PNG/);
    bad(Buffer.alloc(70 * 1024), /64 KB/);
  });
});

describe('F02-D receipt profile on PostgreSQL', { skip: !url }, () => {
  let db; let seq = 0;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); });

  async function tenant() {
    const company = await db.company.create({ data: { id: await uuid(), name: 'Empresa F02D', slug: `f02d-${Date.now()}-${++seq}` } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Admin', email: `f02d-${Date.now()}-${seq}@example.test` } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } });
    return { company, actor, outlet, terminal };
  }

  it('the register profile carries every published template version as history (recovery of absent historical versions), company-scoped', async () => {
    const f = await tenant(), other = await tenant(), t = createPosReceiptTemplateService({ prisma: db }), p = createPosReceiptProfileService({ prisma: db });
    const mk = async (fx, text) => {
      const made = await t.create({ companyId: fx.company.id, actorId: fx.actor.id, input: { name: 'Venta', documentType: 'SALE', paper: 80, design: 'clasico' } });
      let cur = await t.get({ companyId: fx.company.id, id: made.id });
      await t.publish({ companyId: fx.company.id, actorId: fx.actor.id, id: made.id, draftRevision: cur.draftRevision });
      cur = await t.get({ companyId: fx.company.id, id: made.id });
      await t.update({ companyId: fx.company.id, actorId: fx.actor.id, id: made.id, input: { draftRevision: cur.draftRevision, draftBody: { ...cur.draftBody, blocks: [...cur.draftBody.blocks, { id: 'x1', type: 'text', props: { text } }] } } });
      cur = await t.get({ companyId: fx.company.id, id: made.id });
      await t.publish({ companyId: fx.company.id, actorId: fx.actor.id, id: made.id, draftRevision: cur.draftRevision });
    };
    await mk(f, 'segunda'); await mk(other, 'ajena');
    const dev = await p.forDevice({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.terminal.id });
    const h = dev.profile.templates.history;
    assert.equal(h.length, 2); assert.deepEqual(h.map((x) => x.version).sort(), [1, 2]);
    assert.ok(h.every((x) => /^[0-9a-f]{64}$/.test(x.sha256) && x.documentType === 'SALE' && x.body?.schema), 'hash, type and body travel with each version');
    assert.equal(new Set(h.map((x) => x.sha256)).size, 2);
    assert.ok(!JSON.stringify(h).includes('ajena'), 'another company never leaks');
  });

  it('a specific version older than the 60 distributed ones is returned when the register asks for its hash, scoped to its company', async () => {
    const f = await tenant(), other = await tenant(), t = createPosReceiptTemplateService({ prisma: db }), p = createPosReceiptProfileService({ prisma: db });
    const made = await t.create({ companyId: f.company.id, actorId: f.actor.id, input: { name: 'Venta', documentType: 'SALE', paper: 80, design: 'clasico' } });
    const shas = [];
    for (let i = 0; i < 62; i++) {
      let cur = await t.get({ companyId: f.company.id, id: made.id });
      if (i > 0) { await t.update({ companyId: f.company.id, actorId: f.actor.id, id: made.id, input: { draftRevision: cur.draftRevision, draftBody: { ...cur.draftBody, blocks: [...cur.draftBody.blocks.filter((x) => x.id !== 'x'), { id: 'x', type: 'text', props: { text: `v${i}` } }] } } }); cur = await t.get({ companyId: f.company.id, id: made.id }); }
      shas.push((await t.publish({ companyId: f.company.id, actorId: f.actor.id, id: made.id, draftRevision: cur.draftRevision })).published.sha256);
    }
    const dev = (need) => p.forDevice({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.terminal.id, need }).then((x) => x.profile.templates.history);
    assert.equal((await dev([])).length, 60); assert.ok(!(await dev([])).some((v) => v.sha256 === shas[0]), 'the oldest is outside the distributed 60');
    const asked = await dev([shas[0], 'zz', shas[1]]);
    assert.equal(asked.length, 62); assert.ok(asked.some((v) => v.sha256 === shas[0]) && asked.some((v) => v.version === 1));
    const foreign = await p.forDevice({ companyId: other.company.id, outletId: other.outlet.id, terminalId: other.terminal.id, need: [shas[0]] });
    assert.equal(foreign.profile.templates.history.length, 0, 'another company never obtains it');
  });

  it('keeps every published logo by hash and returns only the requested ones to the company that owns them', async () => {
    const f = await tenant(), other = await tenant(), svc = createPosReceiptProfileService({ prisma: db });
    const a = await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 0, logoPngBase64: png(96, 48).toString('base64') } });
    const b = await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 1, logoPngBase64: png(64, 32).toString('base64') } });
    await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 2, logoPngBase64: png(96, 48).toString('base64') } }); // same bytes again: deduplicated
    assert.equal(await db.posReceiptLogoAsset.count({ where: { companyId: f.company.id } }), 2);
    const ask = (company, needLogo) => svc.forDevice({ companyId: company.company.id, outletId: company.outlet.id, terminalId: company.terminal.id, needLogo }).then((x) => x.profile.logoHistory);
    const got = await ask(f, [a.logoSha256, 'zz', '0'.repeat(64)]);
    assert.equal(got.length, 1); assert.equal(got[0].sha256, a.logoSha256); assert.equal(validateLogoPng(Buffer.from(got[0].pngBase64, 'base64')).sha256, a.logoSha256);
    assert.deepEqual(await ask(f, []), [], 'nothing is sent unless asked');
    assert.deepEqual(await ask(other, [a.logoSha256, b.logoSha256]), [], 'another company never obtains it');
  });

  it('defaults to the company name, versions every save, refuses a stale version and audits the change', async () => {
    const f = await tenant(), svc = createPosReceiptProfileService({ prisma: db });
    const d = await svc.get({ companyId: f.company.id });
    assert.equal(d.version, 0); assert.equal(d.businessName, 'Empresa F02D'); assert.equal(d.paperWidth, 58);
    const v1 = await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 0, businessName: 'Cafe\u202e Ñandú', thanks: 'Gracias', paperWidth: 80, showSku: true } });
    assert.equal(v1.version, 1); assert.equal(v1.businessName, 'Cafe Ñandú', 'bidi override stripped'); assert.equal(v1.paperWidth, 80);
    await assert.rejects(svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 0, thanks: 'x' } }), (e) => e.code === 'VERSION_CONFLICT');
    await assert.rejects(svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 1, paperWidth: 100 } }), (e) => e.code === 'VALIDATION_ERROR');
    const v2 = await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 1, logoPngBase64: png(96, 48).toString('base64') } });
    assert.equal(v2.version, 2); assert.ok(v2.hasLogo); assert.match(v2.logoSha256, /^[0-9a-f]{64}$/);
    await assert.rejects(svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 2, logoPngBase64: png(8, 8, [chunk('iTXt', Buffer.from('x'))]).toString('base64') } }), (e) => e.code === 'VALIDATION_ERROR');
    const audits = await db.auditLog.count({ where: { entityType: 'PosReceiptProfile', action: 'pos.receipt.profile.update' } });
    assert.ok(audits >= 2);
    const dev = await svc.forDevice({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.terminal.id });
    assert.equal(dev.profile.outletName, 'Centro'); assert.equal(dev.profile.terminalName, 'Caja 1'); assert.equal(dev.profile.version, 2); assert.ok(dev.profile.logoPngBase64);
    const pv = svc.preview({ input: { businessName: 'Vista <b>', thanks: 'Hola' } });
    assert.ok(pv[58].includes('Vista &lt;b&gt;') && pv[80].includes('width:48ch'));
  });

  it('a document keeps the profile it was issued with; the folio column is primary when rendering', async () => {
    const f = await tenant(), svc = createPosReceiptProfileService({ prisma: db }), docs = createPosReceiptDocuments();
    await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 0, businessName: 'Version Uno', thanks: 'Gracias uno' } });
    const order = { id: await uuid(), companyId: f.company.id, outletId: f.outlet.id, terminalId: f.terminal.id, orderNumber: 7, status: 'PAID', currency: 'MXN',
      subtotalAmount: '43.10', taxAmount: '6.90', totalAmount: '50.00', paidAmount: '50.00', refundedAmount: '0.00',
      lines: [{ id: await uuid(), productId: await uuid(), productName: 'Pan', quantity: '1', unitPrice: '50.00', discountAmount: '0', totalAmount: '50.00', taxAmount: '6.90' }],
      payments: [{ id: await uuid(), paymentMethodId: await uuid(), status: 'CAPTURED', amount: '50.00', tenderedAmount: '50.00', changeAmount: '0.00' }] };
    const first = await docs.snapshot(db, order, 'SALE', 1);
    await svc.update({ companyId: f.company.id, actorId: f.actor.id, input: { version: 1, businessName: 'Version Dos', thanks: 'Gracias dos' } });
    const second = await docs.snapshot(db, order, 'SALE', 2);
    assert.equal(first.document.profile.version, 1); assert.equal(second.document.profile.version, 2);
    const receipt = { companyId: f.company.id, kind: 'SALE', receiptNumber: 1, folioText: 'CTR-C01-00000009', folioNumber: 9n, payload: first, createdAt: new Date() };
    const doc = docs.document(receipt);
    assert.equal(doc.header.folioText, 'CTR-C01-00000009'); assert.equal(doc.header.folioNumber, '9');
    const html = docs.render(doc, 'BROWSER', true).html;
    assert.ok(html.includes('Version Uno') && html.includes('Gracias uno') && !html.includes('Version Dos'), 'reprint uses the issued profile');
    assert.match(html, /Folio +CTR-C01-00000009/); assert.match(html, /Ref\. anterior +#1/); assert.match(html, /Orden +#7/); assert.ok(html.includes('*** COPIA ***'));
    const text = Buffer.from(docs.render(doc, 'BLUETOOTH', false).dataBase64, 'base64').toString('ascii');
    assert.ok(text.split('\n').every((l) => l.length <= 32) && !text.includes('COPIA') && /[ -~\n]*/.test(text));
    const legacy = docs.document({ ...receipt, folioText: null, folioNumber: null, payload: { ...first, document: { ...first.document, profile: undefined } } });
    assert.match(docs.render(legacy, 'BROWSER', false).html, /Folio +#1/);
  });
});
