// Real-PostgreSQL lab: the exact-identifier lookup keeps company, permission and area scope, and the shared searchItemIds
// consumers (list totals/paging/filters) stay correct. Disposable DB only; synthetic data; no AI. Usage: RUNLY_MI02A1_LAB_URL=... node scripts/search-lab/inventory-search-authz-lab.mjs [--json out.json]
import { writeFileSync } from 'node:fs';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';
import { inventoryProvider } from '../../apps/api/src/services/search/inventory-provider.js';
import { runSearch } from '../../apps/api/src/services/search/run-search.js';
import { SEARCH_PROVIDERS } from '../../apps/api/src/services/search/index.js';
import { createInventoryService } from '../../apps/api/src/services/inventory-service.js';
import { createInventoryScope, areasEnabledKey } from '../../apps/api/src/services/inventory-scope.js';

const { db } = connect();
const s = await seed(db);
const co = s.X.id;
const SECRET = 'RESTRICTED-SN-0001', OPEN = 'OPEN-SN-0001';
const areaA = await db.invArea.create({ data: { companyId: co, name: 'Area A' } });
const areaB = await db.invArea.create({ data: { companyId: co, name: 'Area B' } });
await db.invAreaMember.create({ data: { areaId: areaA.id, userId: s.alice.id, role: 'viewer' } });
await db.instanceConfig.create({ data: { key: areasEnabledKey(co), value: 'true' } });
const base = { companyId: co, createdById: s.bob.id };
const restricted = await db.invItem.create({ data: { ...base, name: 'Equipo restringido', serialNumber: SECRET, assetTag: 'AST-R1', areaId: areaB.id } });
const open = await db.invItem.create({ data: { ...base, name: 'Equipo abierto', serialNumber: OPEN, areaId: areaA.id, status: 'available' } });
const mine = await db.invItem.create({ data: { companyId: co, createdById: s.alice.id, name: 'Equipo propio', serialNumber: 'OWN-SN-0001', areaId: areaB.id } });
await db.invItem.createMany({ data: Array.from({ length: 130 }, (_, i) => ({ ...base, name: `Relleno ${i}`, serialNumber: `FILL-777-${i}`, areaId: areaA.id, status: i % 2 ? 'available' : 'maintenance' })) });
await db.invItem.create({ data: { companyId: s.Y.id, createdById: s.carol.id, name: 'Ajeno', serialNumber: SECRET } });

const results = []; let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const search = (q, actor = s.alice.id, companyId = co) => inventoryProvider.search({ prisma: db, companyId, actorId: actor, q, limit: 5 });

// 1) provider with the REAL access/scope services
check('alice no localiza una serie exacta de un area ajena', (await search(SECRET)).items.length === 0);
check('alice no la localiza por fragmento ni por activo', (await search('RESTRICTED')).items.length === 0 && (await search('AST-R1')).items.length === 0);
check('alice localiza la serie exacta de su area', (await search(OPEN)).items[0]?.id === open.id);
check('alice localiza su equipo propio aunque este en otra area (regla own)', (await search('OWN-SN-0001')).items[0]?.id === mine.id);
check('la etiqueta S/N tampoco filtra el area', (await search(`S/N: ${SECRET}`)).items.length === 0);
check('otra empresa con la misma serie no ve el equipo de X', (await search(SECRET, s.carol.id, s.Y.id)).items.every((i) => i.id !== restricted.id));
let denied = false; try { await search(OPEN, s.bob.id); } catch { denied = true; }
check('un usuario sin permiso de inventario falla cerrado', denied);
const tenant = (permissionSet) => ({ companyId: co, isAdmin: false, permissionSet });
const noPerm = await runSearch({ prisma: db, providers: SEARCH_PROVIDERS, tenant: tenant(new Set(['contacts.contacts.read'])), actorId: s.bob.id, q: OPEN, suggest: async () => [] });
check('runSearch sin permiso no devuelve el grupo de inventario', !noPerm.groups.some((g) => g.source === 'inventory'));
const yes = await runSearch({ prisma: db, providers: SEARCH_PROVIDERS, tenant: tenant(new Set(['inventory.item.read'])), actorId: s.alice.id, q: SECRET, suggest: async () => [] });
check('runSearch con permiso y area ajena no devuelve la serie', !yes.groups.some((g) => g.source === 'inventory'));

// 2) shared consumer: the inventory list (also behind MCP runly_inventory_search and the export)
const inventory = createInventoryService({ prisma: db });
const scopeOf = (userId) => createInventoryScope({ prisma: db }).resolve({ companyId: co, userId, userContext: { isAdmin: false, permissionSet: new Set(['inventory.item.read']) } });
const aliceScope = await scopeOf(s.alice.id);
const page1 = await inventory.listItems({ companyId: co, search: '777', page: 1, limit: 50, scope: aliceScope });
const page3 = await inventory.listItems({ companyId: co, search: '777', page: 3, limit: 50, scope: aliceScope });
check('lista: total y paginacion con 130 coincidencias', page1.total === 130 && page1.data.length === 50 && page3.data.length === 30, `total=${page1.total} p1=${page1.data.length} p3=${page3.data.length}`);
const exact = await inventory.listItems({ companyId: co, search: OPEN, page: 1, limit: 50, scope: aliceScope });
check('lista: serie exacta devuelve ese equipo', exact.total === 1 && exact.data[0].id === open.id);
const filtered = await inventory.listItems({ companyId: co, search: OPEN, status: 'maintenance', page: 1, limit: 50, scope: aliceScope });
check('lista: el filtro de estado sigue aplicando sobre una serie exacta', filtered.total === 0);
const hidden = await inventory.listItems({ companyId: co, search: SECRET, page: 1, limit: 50, scope: aliceScope });
check('lista: el alcance por area sigue aplicando sobre una serie exacta', hidden.total === 0);
const admin = await inventory.listItems({ companyId: co, search: SECRET, page: 1, limit: 50, scope: { all: true } });
check('lista: un administrador si la ve', admin.total === 1);

console.log(`\n${results.length - failed}/${results.length} pass`);
const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
await db.$disconnect();
process.exit(failed ? 1 : 0);
