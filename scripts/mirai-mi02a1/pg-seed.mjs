// Synthetic seed for the MI02-A3 real-PostgreSQL lab. Refuses anything but a local runly_mi02a1_lab* database.
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

export function labUrl() {
  const url = process.env.RUNLY_MI02A1_LAB_URL;
  let ok = false; try { const u = new URL(url); ok = ['127.0.0.1', 'localhost'].includes(u.hostname) && /^\/runly_mi02a1_lab/.test(u.pathname); } catch { /* invalid */ }
  if (!ok) throw new Error('RUNLY_MI02A1_LAB_URL must point to a local runly_mi02a1_lab* database');
  return url;
}
export function connect() {
  const queries = [];
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: labUrl() }), log: [{ emit: 'event', level: 'query' }] });
  db.$on('query', e => queries.push(e.query));
  return { db, queries };
}
const PERMS = {
  alice: ['inventory.access', 'inventory.item.read', 'purchases.access', 'purchases.read', 'purchases.order.read', 'fleet.access', 'fleet.vehicles.read', 'fleet.reports.read',
    'projects.access', 'projects.task.read', 'projects.read', 'files.access', 'files.assets.read', 'contacts.access', 'contacts.contacts.read'],
  bob: ['contacts.access', 'contacts.contacts.read'],
};
export async function seed(db) {
  const id = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const tag = (await id()).slice(-8);
  const mk = async (name) => db.company.create({ data: { name: `MI02A3 ${name}`, slug: `mi02a3-${tag}-${name}` } });
  const [X, Y] = [await mk('x'), await mk('y')];
  const user = async n => { const a = await id(); return db.userProfile.create({ data: { authUserId: a, email: `${a}@example.test`, displayName: n } }); };
  const alice = await user('alice'), bob = await user('bob'), carol = await user('carol');
  const perm = async key => (await db.permission.findUnique({ where: { key } })) ?? null;
  const role = async (company, key, keys) => {
    const r = await db.role.create({ data: { companyId: company.id, key: `${key}-${tag}`, name: key } });
    for (const k of keys) { const p = await perm(k); if (p) await db.rolePermission.create({ data: { roleId: r.id, permissionId: p.id } }); }
    return r;
  };
  const rAlice = await role(X, 'reader', PERMS.alice), rBob = await role(X, 'contacts', PERMS.bob), rCarol = await role(Y, 'reader', PERMS.alice);
  await db.membership.create({ data: { companyId: X.id, userId: alice.id, roleId: rAlice.id } });
  await db.membership.create({ data: { companyId: X.id, userId: bob.id, roleId: rBob.id } });
  await db.membership.create({ data: { companyId: Y.id, userId: carol.id, roleId: rCarol.id } });
  // Inventory: 3 switches + 2 laptops in X, 1 switch in Y.
  const cat = async (c, n) => db.invCategory.create({ data: { companyId: c.id, name: n } });
  const [sw, lap, swY] = [await cat(X, 'Switch'), await cat(X, 'Laptop'), await cat(Y, 'Switch')];
  const items = [];
  for (let i = 1; i <= 3; i++) items.push(await db.invItem.create({ data: { companyId: X.id, name: `Switch Core ${i}`, categoryId: sw.id, serialNumber: `SWX-00${i}`, createdById: alice.id } }));
  for (let i = 1; i <= 2; i++) items.push(await db.invItem.create({ data: { companyId: X.id, name: `Laptop Oficina ${i}`, categoryId: lap.id, serialNumber: `LAP-00${i}`, createdById: alice.id } }));
  await db.invItem.create({ data: { companyId: Y.id, name: 'Switch Ajeno', categoryId: swY.id, serialNumber: 'SWY-001', createdById: carol.id } });
  // Fleet
  for (const [plate, status] of [['ABC-001', 'active'], ['ABC-002', 'maintenance'], ['ABC-003', 'active']]) await db.fleetVehicle.create({ data: { companyId: X.id, plate, status } });
  await db.fleetVehicle.create({ data: { companyId: Y.id, plate: 'ZZZ-999', status: 'active' } });
  // Contacts
  for (const n of ['Ana Proveedora', 'Beto Cliente', 'Carla Servicios']) await db.contact.create({ data: { companyId: X.id, type: 'supplier', name: n } });
  await db.contact.create({ data: { companyId: Y.id, type: 'supplier', name: 'Ana Ajena' } });
  // Projects: 2 tasks assigned to alice (one done), 1 to bob's colleague carol-less (unassigned); another project in Y.
  const project = await db.project.create({ data: { companyId: X.id, name: 'Proyecto Aeropuerto', ownerId: alice.id } });
  await db.projectMember.create({ data: { projectId: project.id, userId: alice.id } });
  const todo = await db.taskStatus.create({ data: { projectId: project.id, name: 'Por hacer', position: 0 } });
  const tasks = [];
  for (const [i, title] of ['Instalar switches', 'Revisar cableado', 'Cerrar acta'].entries()) {
    const t = await db.task.create({ data: { projectId: project.id, statusId: todo.id, title, position: i, createdBy: alice.id, assigneeId: i < 2 ? alice.id : null } });
    tasks.push(t);
  }
  const projectY = await db.project.create({ data: { companyId: Y.id, name: 'Proyecto Ajeno', ownerId: carol.id } });
  const todoY = await db.taskStatus.create({ data: { projectId: projectY.id, name: 'Por hacer', position: 0 } });
  await db.task.create({ data: { projectId: projectY.id, statusId: todoY.id, title: 'Tarea ajena', position: 0, createdBy: carol.id } });
  // Purchases: 2 orders in X, 1 in Y.
  const pcase = async (c, n) => db.purchaseCase.create({ data: { companyId: c.id, number: `CP-${n}`, sequence: n, title: `Caso ${n}` } });
  for (const n of [1, 2]) { const c = await pcase(X, n); await db.purchaseOrder.create({ data: { companyId: X.id, caseId: c.id, number: `OC-000${n}`, sequence: n, status: 'REGISTERED', subtotal: null, tax: null, total: null } }); }
  const cY = await pcase(Y, 9); await db.purchaseOrder.create({ data: { companyId: Y.id, caseId: cY.id, number: 'OC-9999', sequence: 9, status: 'REGISTERED', subtotal: null, tax: null, total: null } });
  // Evidence: 2 photos linked to the first switch.
  for (const n of [1, 2]) {
    const f = await db.fileAsset.create({ data: { bucket: 'lab', objectKey: `mi02a3/${tag}/foto-${n}.jpg`, originalName: `foto-switch-${n}.jpg`, mimeType: 'image/jpeg', sizeBytes: 1000 + n, moduleKey: 'runly.inventory', entityType: 'InvItem', entityId: X.id, uploadedById: alice.id } });
    await db.invItemFile.create({ data: { itemId: items[0].id, fileAssetId: f.id, label: `Foto ${n}` } });
  }
  // Explorer files: 2 visible to alice in X, 1 in Y.
  for (const [c, u, n] of [[X, alice, 'acta-instalacion.pdf'], [X, alice, 'plano-switches.pdf'], [Y, carol, 'archivo-ajeno.pdf']])
    await db.fileAsset.create({ data: { bucket: 'lab', objectKey: `mi02a3/${tag}/${n}`, originalName: n, mimeType: 'application/pdf', sizeBytes: 2048, moduleKey: 'runly.files', entityType: 'AtlasFile', entityId: c.id, uploadedById: u.id } });
  return { tag, X, Y, alice, bob, carol, items, tasks, roles: { rAlice, rBob }, id };
}
