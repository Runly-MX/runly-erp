// Real-PostgreSQL lab for the navbar inventory search (disposable DB only, see scripts/mirai-mi02a1/lab-up.sh).
// Synthetic fixtures; no AI provider is called. Usage: RUNLY_MI02A1_LAB_URL=... node scripts/search-lab/inventory-search-lab.mjs [--json out.json]
import { writeFileSync } from 'node:fs';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';
import { inventoryProvider } from '../../apps/api/src/services/search/inventory-provider.js';

const { db } = connect();
const s = await seed(db);
const SERIAL = '7XK9-QR52NT-884';
const co = s.X.id;
const brand = await db.invBrand.create({ data: { companyId: co, name: 'Dell' } });
const loc = await db.invLocation.create({ data: { companyId: co, name: 'Almacen Norte' } });
const base = { companyId: co, createdById: s.alice.id, brandId: brand.id };
// 650 fillers (created first, so the target is NOT early in heap order): same brand/model, serials that share the fragment "884" and notes quoting the target serial.
const fillers = Array.from({ length: 650 }, (_, i) => ({ ...base, name: `Dell Latitude ${i}`, model: 'Latitude 5420', serialNumber: `FILL-884-${i}`, notes: `reemplaza a ${SERIAL}` }));
await db.invItem.createMany({ data: fillers });
const target = await db.invItem.create({ data: { ...base, name: 'Laptop Latitude', model: 'Latitude 5420', serialNumber: SERIAL, assetTag: 'AST-0042', folio: 'FOL-0042', locationId: loc.id } });
const similar = await db.invItem.create({ data: { ...base, name: 'Laptop Latitude B', model: 'Latitude 5420', serialNumber: `${SERIAL}0`, assetTag: 'AST-00420' } });
await db.invItem.create({ data: { companyId: s.Y.id, createdById: s.carol.id, name: 'Equipo ajeno', serialNumber: SERIAL } });
const cf = await db.invCustomField.create({ data: { companyId: co, label: 'Proyecto', fieldKey: 'proyecto', fieldType: 'text' } });
await db.invCustomFieldValue.create({ data: { itemId: target.id, fieldId: cf.id, value: 'Necesidades Aeropuerto' } });

const run = async (q, actorId = s.alice.id, companyId = co) => { const t = performance.now(); const r = await inventoryProvider.search({ prisma: db, companyId, actorId, q, limit: 5 }); return { r, ms: Math.round(performance.now() - t) }; };
const results = []; let failed = 0;
const check = async (name, q, expect, opts = {}) => {
  const { r, ms } = await run(q, opts.actor, opts.company);
  const ids = r.items.map((i) => i.id);
  const ok = expect(r, ids);
  if (!ok) failed++;
  results.push({ name, q, ok, ms, first: r.items[0]?.title ?? null, matchedIn: r.items[0]?.matchedIn ?? null, total: r.total });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} [${ms} ms] first=${r.items[0]?.title ?? '-'} matchedIn=${r.items[0]?.matchedIn ?? '-'}`);
};
const first = (id) => (r, ids) => ids[0] === id;
await check('serial exacto (650 notas lo citan)', SERIAL, first(target.id));
await check('serial en minusculas', SERIAL.toLowerCase(), first(target.id));
await check('fragmento final (884)', '884', (r, ids) => ids.includes(target.id));
await check('fragmento medio (QR52NT)', 'QR52NT', (r, ids) => ids[0] === target.id);
await check('numero de activo', 'AST-0042', first(target.id));
await check('folio', 'FOL-0042', first(target.id));
await check('marca + modelo', 'Dell Latitude 5420', (r) => r.total >= 650);
await check('ubicacion', 'Almacen Norte', first(target.id));
await check('campo personalizado', 'Necesidades Aeropuerto', (r, ids) => ids[0] === target.id);
await check('serie parecida no es exacta', `${SERIAL}0`, first(similar.id));
await check('prefijo S/N', `S/N: ${SERIAL}`, first(target.id));
await check('inexistente', 'ZZZ-NO-EXISTE-1', (r) => r.items.length === 0);
await check('otra empresa no ve la serie', SERIAL, (r, ids) => !ids.includes(target.id), { actor: s.carol.id, company: s.Y.id });
console.log(`\n${results.length - failed}/${results.length} pass`);
const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
await db.$disconnect();
process.exit(failed ? 1 : 0);
