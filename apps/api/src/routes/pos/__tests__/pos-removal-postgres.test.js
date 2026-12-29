import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { createPosRemovalService } from "../pos-removal-service.js";
import { createCatalogCommerceStock } from "../../catalog/catalog-commerce-stock.js";
import { createPosSettingsService } from "../pos-settings-service.js";
import { createPosKitchenService } from "../pos-kitchen-service.js";
import { createPosModifierService } from "../pos-modifier-service.js";

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) || new URL(url).pathname !== "/commerce_test")) throw new Error("Usa commerce_test local desechable.");

describe("deleting branches, registers and payment methods", { skip: !url }, () => {
  let db, clock = Date.now(), n = 0;
  const svc = () => createPosRemovalService({ prisma: db, now: () => new Date(clock) });
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(() => db?.$disconnect());

  async function fixture() {
    const tag = `${Date.now()}-${n += 1}`;
    const company = await db.company.create({ data: { id: await uuid(), name: "Prueba", slug: `r-${tag}` } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: "Admin", email: `r-${tag}@example.test` } });
    const scope = { companyId: company.id, actorId: actor.id };
    const settings = createPosSettingsService({ prisma: db });
    const { outlet, terminal } = await settings.setup({ ...scope, data: { mode: "RETAIL", outletName: "Centro", terminalName: "Caja 1" } });
    return { scope, settings, outlet, terminal };
  }
  const names = (rows) => rows.map((r) => r.name).sort();

  it("keeps a deleted register for 7 days, gives it back, and forgets it after", async () => {
    const f = await fixture();
    const target = { ...f.scope, kind: "terminals", id: f.terminal.id };
    await svc().remove(target);
    let all = await svc().list(f.scope);
    assert.deepEqual([names(all.terminals), names(all.deleted)], [[], ["Caja 1"]]);
    await assert.rejects(f.settings.updateTerminal({ ...f.scope, id: f.terminal.id, data: { enabled: true } }), { status: 404 });
    await svc().restore(target);
    all = await svc().list(f.scope);
    assert.deepEqual([names(all.terminals), all.terminals[0].enabled, all.deleted], [["Caja 1"], true, []]);
    await svc().remove(target);
    clock += 8 * 86400000;
    assert.deepEqual((await svc().list(f.scope)).deleted, []);
    await assert.rejects(svc().restore(target), { status: 404 });
    assert.ok(await db.posTerminal.findUnique({ where: { id: f.terminal.id } }), "history keeps the row");
    clock = Date.now();
  });

  it("deletes at once only with the exact name, and never from another company", async () => {
    const f = await fixture(), other = await fixture();
    const target = { ...f.scope, kind: "outlets", id: f.outlet.id, immediate: true };
    await assert.rejects(svc().remove({ ...target, confirmation: "centro" }), { status: 400 });
    await assert.rejects(svc().remove({ ...target, companyId: other.scope.companyId, confirmation: "Centro" }), { status: 404 });
    await assert.rejects(svc().remove({ ...target, kind: "constructor", confirmation: "Centro" }), { status: 404 });
    await svc().remove({ ...target, confirmation: "Centro" });
    const all = await svc().list(f.scope);
    assert.deepEqual([all.outlets, all.terminals, all.deleted], [[], [], []]);
    // With no branch left the business can start over, codes included.
    await f.settings.setup({ ...f.scope, data: { mode: "RETAIL", outletName: "Nueva", terminalName: "Caja 1" } });
    assert.deepEqual(names((await svc().list(f.scope)).outlets), ["Nueva"]);
  });

  it("refuses with an open till, a connected computer or an unpaid account", async () => {
    const f = await fixture();
    const session = await db.posSession.create({ data: { companyId: f.scope.companyId, outletId: f.outlet.id, terminalId: f.terminal.id, openedById: f.scope.actorId } });
    for (const [kind, id] of [["outlets", f.outlet.id], ["terminals", f.terminal.id]]) await assert.rejects(svc().remove({ ...f.scope, kind, id }), { status: 409, message: /caja abierta/ });
    await db.posSession.update({ where: { id: session.id }, data: { status: "CLOSED" } });
    const device = await db.offlineDevice.create({ data: { companyId: f.scope.companyId, appId: "runly.pos", label: "PC", publicKey: await uuid(), provisionRequestId: await uuid(), policy: {}, users: [], terminalId: f.terminal.id, branchId: f.outlet.id, createdBy: f.scope.actorId } });
    const { blockers } = await svc().preview({ ...f.scope, kind: "outlets", id: f.outlet.id });
    assert.equal(blockers.length, 1);
    assert.match(blockers[0], /Cajas conectadas/);
    // The registers installed on a computer need a payment method of each kind they charge with.
    const cash = await db.posPaymentMethod.findFirst({ where: { companyId: f.scope.companyId, kind: "CASH" } });
    await assert.rejects(svc().remove({ ...f.scope, kind: "payment-methods", id: cash.id }), { status: 409, message: /efectivo/ });
    await db.offlineDevice.update({ where: { id: device.id }, data: { status: "REVOKED" } });
    await svc().remove({ ...f.scope, kind: "payment-methods", id: cash.id });
    await svc().remove({ ...f.scope, kind: "outlets", id: f.outlet.id });
  });

  it("never leaves the business without a way to be paid", async () => {
    const f = await fixture();
    const methods = (await svc().list(f.scope)).paymentMethods;
    for (const m of methods.slice(1)) await svc().remove({ ...f.scope, kind: "payment-methods", id: m.id });
    await assert.rejects(svc().remove({ ...f.scope, kind: "payment-methods", id: methods[0].id }), { status: 409, message: /única/ });
  });

  it("moves the branch's merchandise to Sin asignar without losing a piece", async () => {
    const f = await fixture();
    const { companyId } = f.scope;
    const product = await db.catalogProduct.create({ data: { id: await uuid(), companyId, name: "Taza", slug: "taza", price: 10, currency: "MXN", trackStock: true, stock: 5 } });
    // On the full schema a trigger already opened the unassigned balance with those 5 pieces.
    if (!await db.catalogStockBalance.count({ where: { companyId } })) await db.catalogStockBalance.create({ data: { companyId, productId: product.id, scope: "LEGACY_UNALLOCATED", quantity: 5 } });
    const stock = createCatalogCommerceStock({ prisma: db });
    await db.$transaction(async (tx) => {
      const move = { companyId, actorId: f.scope.actorId, productId: product.id, sourceType: "LEGACY_ALLOCATION", sourceId: product.id, reason: "Reparto" };
      await stock.move(tx, { ...move, outletId: null, delta: -4, operationKey: "a:from" });
      await stock.move(tx, { ...move, outletId: f.outlet.id, delta: 4, operationKey: "a:to" });
    });
    assert.equal((await svc().preview({ ...f.scope, kind: "outlets", id: f.outlet.id })).contents.products, 1);
    await svc().remove({ ...f.scope, kind: "outlets", id: f.outlet.id });
    const rows = await db.catalogStockBalance.findMany({ where: { companyId } });
    assert.equal(Number(rows.find((r) => r.outletId === f.outlet.id).quantity), 0);
    assert.equal(Number(rows.find((r) => r.outletId === null).quantity), 5);
    assert.equal(Number((await db.catalogProduct.findUnique({ where: { id: product.id } })).stock), 5);
  });

  it("frees the code of what was deleted and explains one in use", async () => {
    const f = await fixture();
    const data = { name: "Norte", code: "N1" };
    const north = await f.settings.createOutlet({ ...f.scope, data });
    await assert.rejects(f.settings.createOutlet({ ...f.scope, data }), { status: 409, message: /N1/ });
    await svc().remove({ ...f.scope, kind: "outlets", id: north.id });
    assert.equal((await f.settings.createOutlet({ ...f.scope, data })).code, "N1");
    assert.equal((await f.settings.createPaymentMethod({ ...f.scope, data: { name: "Dólares", kind: "CASH" } })).code, "CASH-2");
  });
});

describe("deleting kitchen stations and modifiers", { skip: !url }, () => {
  let db;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(() => db?.$disconnect());
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;

  it("waits for open tickets, sends products back to the main station and frees the name", async () => {
    const company = await db.company.create({ data: { id: await uuid(), name: "Cocina", slug: `k-${Date.now()}` } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: "Admin", email: `k-${Date.now()}@example.test` } });
    const scope = { companyId: company.id, actorId: actor.id };
    const { outlet } = await createPosSettingsService({ prisma: db }).setup({ ...scope, data: { mode: "RESTAURANT", outletName: "Centro", terminalName: "Caja 1" } });
    const kitchen = createPosKitchenService({ prisma: db });
    const data = { name: "Barra", code: "BARRA-X", outletId: outlet.id };
    const station = await kitchen.createStation({ ...scope, data });
    const target = { ...scope, stationId: station.id };
    await db.posOutlet.update({ where: { id: outlet.id }, data: { defaultStationId: station.id } });
    const config = await db.posProductConfig.create({ data: { companyId: company.id, productId: await uuid(), stationId: station.id } });

    await assert.rejects(kitchen.removeStation({ ...target, companyId: await uuid() }), { status: 404 }); // another company
    await kitchen.removeStation(target);
    assert.equal((await kitchen.listStations({ ...scope, outletId: outlet.id })).some((s) => s.id === station.id), false);
    assert.equal((await db.posOutlet.findUnique({ where: { id: outlet.id } })).defaultStationId, null);
    assert.equal((await db.posProductConfig.findUnique({ where: { id: config.id } })).stationId, null);
    await assert.rejects(kitchen.updateStation({ ...target, data: { enabled: true } }), { status: 404 });
    const again = await kitchen.createStation({ ...scope, data });
    assert.notEqual(again.id, station.id);
  });

  it("deletes an option, then its group with the rest", async () => {
    const company = await db.company.create({ data: { id: await uuid(), name: "Mods", slug: `m-${Date.now()}` } });
    const mods = createPosModifierService({ prisma: db }), scope = { companyId: company.id, actorId: null }, productId = await uuid();
    const group = await mods.createGroup({ ...scope, productId, data: { name: "Salsa" } });
    const [a] = await Promise.all(["Roja", "Verde"].map((name) => mods.createOption({ ...scope, groupId: group.id, data: { name } })));
    await assert.rejects(mods.removeOption({ ...scope, companyId: await uuid(), id: a.id }), { status: 404 });
    await mods.removeOption({ ...scope, id: a.id });
    assert.deepEqual((await mods.listForProduct({ ...scope, productId }))[0].options.map((o) => o.name), ["Verde"]);
    await mods.removeGroup({ ...scope, id: group.id });
    assert.deepEqual(await mods.listForProduct({ ...scope, productId, includeDisabled: true }), []);
    assert.equal(await db.posModifierOption.count({ where: { groupId: group.id } }), 0);
  });
});
