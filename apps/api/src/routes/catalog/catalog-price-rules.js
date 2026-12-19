// F05-C price rules: CRUD with a per-company rule-set version, and cart evaluation through the shared engine
// (packages/local-identity pricing.js, the same one the register runs in Rust). Evaluation never reads the clock
// of a device: central uses its own `now`.
import { z } from 'zod';
import { priceCart, parseScaled, formatMinor } from '@runly/local-identity';
import { CommerceError } from '../pos/pos-contracts.js';

const dec = (max) => z.string().regex(new RegExp(`^\\d{1,9}(\\.\\d{1,${max}})?$`));
const uuid = z.string().uuid();
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
const target = z.object({ productIds: z.array(uuid).max(500).optional(), categoryIds: z.array(uuid).max(100).optional() }).strict();
const common = { name: z.string().trim().min(1).max(120), priority: z.number().int().min(0).max(1000).default(100), active: z.boolean().default(true), target: target.optional(),
  outletIds: z.array(uuid).max(200).optional(), customerGroups: z.array(z.string().min(1).max(60)).max(50).optional(), validFrom: iso.optional(), validTo: iso.optional(), limited: z.boolean().optional(), minQty: dec(3).optional() };
export const priceRuleBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PRICE'), unitPrice: dec(2), ...common }).strict(),
  z.object({ kind: z.literal('PERCENT'), percent: dec(4).refine((v) => Number(v) > 0 && Number(v) <= 100), ...common }).strict(),
  z.object({ kind: z.literal('AMOUNT'), amount: dec(2), ...common }).strict(),
  z.object({ kind: z.literal('BUY_PAY'), buy: z.number().int().min(2).max(100), pay: z.number().int().min(1).max(99), ...common }).strict().refine((r) => r.pay < r.buy, 'pay debe ser menor que buy'),
  z.object({ kind: z.literal('BUNDLE'), bundlePrice: dec(2), components: z.array(z.object({ productId: uuid, quantity: dec(3) }).strict()).min(2).max(20), ...common }).strict(),
]).refine((r) => !r.validFrom || !r.validTo || r.validFrom < r.validTo, 'La vigencia termina antes de empezar.');

const bad = (m, s = 400) => new CommerceError('VALIDATION_ERROR', m, s);
// The name travels with the rule (rc.4: the register shows it on the cart line and the tile); the engines ignore it.
const toEngine = (row) => ({ ...row.rule, id: row.id, active: row.active });

export function createCatalogPriceRules({ prisma }) {
  const parse = (body) => { const r = priceRuleBody.safeParse(body); if (!r.success) throw bad(r.error.issues[0]?.message ?? 'Regla inválida.'); return r.data; };
  async function bump(tx, companyId) {
    const row = await tx.catalogPriceRuleSet.upsert({ where: { companyId }, create: { companyId, version: 2 }, update: { version: { increment: 1 } } });
    const rules = (await tx.catalogPriceRule.findMany({ where: { companyId, active: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(toEngine);
    await tx.catalogPriceRuleSetVersion.upsert({ where: { companyId_version: { companyId, version: row.version } }, create: { companyId, version: row.version, body: rules }, update: { body: rules } });
    return row.version;
  }
  async function ruleSet(companyId, db = prisma) {
    const [rows, set] = await Promise.all([db.catalogPriceRule.findMany({ where: { companyId, active: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), db.catalogPriceRuleSet.findUnique({ where: { companyId } })]);
    return { version: set?.version ?? 1, rules: rows.map(toEngine) };
  }
  async function save(companyId, actorId, id, body) {
    const { active, name, ...rule } = parse(body);
    return prisma.$transaction(async (tx) => {
      let row;
      if (id) {
        const found = await tx.catalogPriceRule.findFirst({ where: { id, companyId } });
        if (!found) throw new CommerceError('NOT_FOUND', 'Regla no encontrada.', 404);
        row = await tx.catalogPriceRule.update({ where: { id }, data: { name, rule: { ...rule, name }, active } });
      } else row = await tx.catalogPriceRule.create({ data: { companyId, name, rule: { ...rule, name }, active, createdById: actorId ?? null } });
      const version = await bump(tx, companyId);
      return { id: row.id, name, active: row.active, ...rule, ruleSetVersion: version };
    });
  }
  async function remove(companyId, id) {
    return prisma.$transaction(async (tx) => {
      const r = await tx.catalogPriceRule.deleteMany({ where: { id, companyId } });
      if (!r.count) throw new CommerceError('NOT_FOUND', 'Regla no encontrada.', 404);
      return { ruleSetVersion: await bump(tx, companyId) };
    });
  }
  async function list(companyId) {
    const [rows, set] = await Promise.all([prisma.catalogPriceRule.findMany({ where: { companyId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }), prisma.catalogPriceRuleSet.findUnique({ where: { companyId } })]);
    return { ruleSetVersion: set?.version ?? 1, rules: rows.map((r) => ({ id: r.id, active: r.active, ...r.rule })) };
  }
  // lines: [{ productId, quantity, factor? }] priced with the catalog price; returns engine lines + the product facts.
  async function preview(companyId, { outletId, customerGroup, lines }, at = new Date()) {
    if (!Array.isArray(lines) || lines.length === 0 || lines.length > 200) throw bad('El carrito debe tener entre 1 y 200 líneas.');
    const products = await prisma.catalogProduct.findMany({ where: { companyId, id: { in: [...new Set(lines.map((l) => l.productId))] } }, select: { id: true, price: true, categoryId: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    const input = lines.map((l, i) => {
      const p = byId.get(l.productId); if (!p) throw new CommerceError('NOT_FOUND', 'Producto no encontrado.', 404);
      return { lineId: String(i), productId: p.id, categoryId: p.categoryId ?? undefined, quantity: String(l.quantity), unitPrice: p.price.toFixed(2), factor: l.factor };
    });
    const set = await ruleSet(companyId);
    try { return priceCart(set, { at: at.toISOString().replace(/\.\d{3}Z$/, 'Z'), outletId, customerGroup }, input); } catch (e) { throw bad(e.message === 'INVALID_QUANTITY' ? 'Cantidad inválida.' : 'Importe inválido.'); }
  }
  // Re-evaluates a consolidated offline sale with the exact rule set version its register held. Returns null when it checks
  // out (or no rule was involved) and a message when a line's rule discount differs: the caller reconciles, never reprices.
  async function verifySale(db, companyId, outletId, lines, customerGroup = undefined) {
    const priced = lines.find((l) => l.pricing?.ruleSetVersion != null);
    if (!priced && !lines.some((l) => parseScaled(l.ruleDiscount ?? '0', 2) > 0n)) return null;
    if (!priced) return 'Descuento de regla sin versión de reglas.';
    const snap = await db.catalogPriceRuleSetVersion.findUnique({ where: { companyId_version: { companyId, version: priced.pricing.ruleSetVersion } } });
    if (!snap) return 'La versión de reglas de precio de la caja no existe en la instancia.';
    const products = await db.catalogProduct.findMany({ where: { companyId, id: { in: lines.map((l) => l.snapshot.productId) } }, select: { id: true, categoryId: true } });
    const cat = new Map(products.map((p) => [p.id, p.categoryId]));
    const out = priceCart({ version: snap.version, rules: snap.body }, { at: priced.pricing.at, outletId, offline: true, customerGroup },
      lines.map((l, i) => ({ lineId: String(i), productId: l.snapshot.productId, categoryId: cat.get(l.snapshot.productId) ?? undefined, quantity: l.quantity, unitPrice: l.snapshot.unitPrice })));
    for (const [i, l] of lines.entries()) {
      const g = (u) => (parseScaled(u, 2) * parseScaled(l.quantity, 3, 'INVALID_QUANTITY') + 500n) / 1000n;
      const o = out.lines[i];
      const expected = g(l.snapshot.unitPrice) - g(o.unitPrice) + parseScaled(o.discountAmount, 2);
      if (formatMinor(expected) !== formatMinor(parseScaled(l.ruleDiscount ?? '0', 2))) return `El descuento de reglas de la línea ${i + 1} no coincide con las reglas v${snap.version}.`;
    }
    return null;
  }
  // Central/restaurant orders: re-evaluates the open lines and returns the line changes (rule discount stacked on the
  // manual one that was already there). Rule effects are stored in line.pricing so they can be told apart from manual ones.
  async function repriceLines(db, companyId, outletId, lines, at = new Date(), customerId = null) {
    // A line pinned by a quote conversion keeps the quoted price until someone edits it explicitly.
    const live = lines.filter((l) => l.productId && !l.voided && !l.pricing?.pinned);
    if (!live.length) return [];
    const set = await ruleSet(companyId, db);
    const prev = (l) => parseScaled(String(l.pricing?.ruleDiscount ?? '0'), 2);
    if (!set.rules.length && !live.some((l) => prev(l) > 0n)) return [];
    const products = await db.catalogProduct.findMany({ where: { companyId, id: { in: [...new Set(live.map((l) => l.productId))] } }, select: { id: true, categoryId: true } });
    const cat = new Map(products.map((p) => [p.id, p.categoryId]));
    const profile = customerId ? await db.posCustomerProfile.findUnique({ where: { companyId_contactId: { companyId, contactId: customerId } } }) : null;
    const customerGroup = profile?.enabled ? profile.priceGroup ?? undefined : undefined;
    const out = priceCart(set, { at: at.toISOString().replace(/\.\d{3}Z$/, 'Z'), outletId, customerGroup }, live.map((l) => ({ lineId: l.id, productId: l.productId, categoryId: cat.get(l.productId) ?? undefined, quantity: String(l.quantity), unitPrice: String(l.unitPrice) })));
    const changes = [];
    for (const [i, l] of live.entries()) {
      const g = (u) => (parseScaled(String(u), 2) * parseScaled(String(l.quantity), 3, 'INVALID_QUANTITY') + 500n) / 1000n;
      const o = out.lines[i];
      const rule = g(l.unitPrice) - g(o.unitPrice) + parseScaled(o.discountAmount, 2);
      const manual = parseScaled(String(l.discountAmount ?? '0'), 2) - prev(l);
      const next = (manual > 0n ? manual : 0n) + rule, cap = g(l.unitPrice);
      const discountAmount = formatMinor(next > cap ? cap : next);
      const pricing = rule > 0n ? { ruleSetVersion: out.ruleSetVersion, appliedRuleIds: o.appliedRuleIds, ruleDiscount: formatMinor(rule), at: at.toISOString() } : null;
      if (discountAmount !== formatMinor(parseScaled(String(l.discountAmount ?? '0'), 2)) || JSON.stringify(pricing?.appliedRuleIds ?? null) !== JSON.stringify(l.pricing?.appliedRuleIds ?? null)) changes.push({ id: l.id, discountAmount, pricing });
    }
    return changes;
  }
  return { list, save, remove, ruleSet, preview, verifySale, repriceLines };
}
