import { createPosCommandService } from "./pos-command-service.js";
import { createCatalogCommerceStock } from "../catalog/catalog-commerce-stock.js";
import { PosServiceError, requireCompanyId, writeAudit } from "./service-helpers.js";

// Deleting branches, registers and payment methods. The row is never dropped: past sales, cuts and receipts keep its name.
// It leaves every operating list at once (enabled = false); until deletesAt it can come back, after it is gone for good.
export const GRACE_DAYS = 7;
const UNPAID = ["DRAFT", "OPEN", "SENT", "PARTIALLY_SERVED", "SERVED"];
const KINDS = {
  outlets: { model: "posOutlet", entity: "PosOutlet", action: "pos.outlet", missing: "Sucursal no encontrada." },
  terminals: { model: "posTerminal", entity: "PosTerminal", action: "pos.terminal", missing: "Caja no encontrada." },
  "payment-methods": { model: "posPaymentMethod", entity: "PosPaymentMethod", action: "pos.payment_method", missing: "Forma de pago no encontrada." },
};
const PAYMENT_KINDS = { CASH: "efectivo", CARD: "tarjeta", TRANSFER: "transferencia", CREDIT: "crédito", POINTS: "puntos" };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function createPosRemovalService({ prisma, now = () => new Date() }) {
  const commands = createPosCommandService({ prisma });
  const stock = createCatalogCommerceStock({ prisma });

  const kindOf = (kind) => {
    if (!Object.hasOwn(KINDS, kind)) throw new PosServiceError("No encontrado.", 404);
    return KINDS[kind];
  };
  async function find(db, companyId, kind, id) {
    const { model, missing } = kindOf(kind);
    const row = /^[0-9a-f-]{36}$/i.test(id ?? "")
      ? await db[model].findFirst({ where: { id, companyId, OR: [{ deletesAt: null }, { deletesAt: { gt: now() } }] } })
      : null;
    if (!row) throw new PosServiceError(missing, 404);
    return row;
  }

  // What stops the deletion, in the user's words and with the way out, and what goes with it.
  async function assess(db, companyId, kind, row) {
    const blockers = [];
    const add = (count, text) => { if (count) blockers.push(typeof text === "function" ? text(count) : text); };
    if (kind === "payment-methods") {
      const others = await db.posPaymentMethod.findMany({ where: { companyId, enabled: true, deletesAt: null, id: { not: row.id } }, select: { kind: true } });
      if (row.enabled && !others.length) blockers.push("Es tu única forma de pago. Agrega otra antes de eliminarla.");
      else if (row.enabled && !others.some((m) => m.kind === row.kind)) {
        // Registers installed on a computer import their sales by kind: without one, those sales stay waiting for review.
        add(await db.offlineDevice.count({ where: { companyId, status: "ACTIVE", terminalId: { not: null } } }),
          `Tus cajas conectadas cobran con ${PAYMENT_KINDS[row.kind] ?? row.name}. Agrega otra forma de pago de ese tipo antes de eliminar esta.`);
      }
      return { blockers, contents: {} };
    }

    const outlet = kind === "outlets";
    const terminals = outlet ? await db.posTerminal.findMany({ where: { companyId, outletId: row.id }, select: { id: true, deletesAt: true } }) : [row];
    const ids = terminals.map((t) => t.id);
    const place = outlet ? { outletId: row.id } : { terminalId: row.id };
    add(await db.posSession.count({ where: { companyId, ...place, status: "OPEN" } }), (n) => `Tiene ${plural(n, "caja abierta", "cajas abiertas")}. Haz el corte primero.`);
    add(await db.posOrder.count({ where: { companyId, ...place, status: { in: UNPAID }, lines: { some: { voided: false } } } }),
      (n) => `Tiene ${plural(n, "cuenta o apartado sin terminar", "cuentas o apartados sin terminar")}. Cóbralos o cancélalos primero.`);
    add(await db.offlineDevice.count({ where: { companyId, status: "ACTIVE", OR: [{ terminalId: { in: ids } }, ...(outlet ? [{ branchId: row.id }] : [])] } }),
      (n) => `Tiene ${plural(n, "computadora o tableta conectada", "computadoras o tabletas conectadas")}, que ${n === 1 ? "puede" : "pueden"} guardar ventas sin enviar. Desconéctala en Cajas conectadas primero.`);
    if (!outlet) {
      const links = await db.posDeviceLink.count({ where: { companyId, terminalId: row.id, revokedAt: null } });
      return { blockers, contents: { links } };
    }
    add(await db.posWaiterShift.count({ where: { companyId, outletId: row.id, status: "OPEN" } }), (n) => `Hay ${plural(n, "turno de mesero abierto", "turnos de mesero abiertos")}. Ciérralos primero.`);
    add(await db.edgeInstallation.count({ where: { companyId, outletId: row.id, status: { not: "REVOKED" } } }), "Tiene un servidor local instalado. Desconéctalo en Cajas conectadas primero.");
    const booked = await db.posReservation.count({ where: { companyId, outletId: row.id, status: "CONFIRMED", scheduledAt: { gte: now() } } })
      + await db.posAppointment.count({ where: { companyId, outletId: row.id, status: "SCHEDULED", startsAt: { gte: now() } } });
    add(booked, (n) => `Tiene ${plural(n, "reserva o cita próxima", "reservas o citas próximas")}. Cancélalas o atiéndelas primero.`);
    add(await db.posBookingLink.count({ where: { companyId, outletId: row.id, mode: "engine" } }), "Recibe reservas en línea. Desactívalas en Reservas y citas primero.");
    add(await db.websiteSite.count({ where: { companyId, stockOutletId: row.id } }), "Tu tienda en línea vende la mercancía de esta sucursal. Elige otra en Sitio web primero.");
    const products = await db.catalogStockBalance.count({ where: { companyId, outletId: row.id, quantity: { not: 0 } } });
    return { blockers, contents: { terminals: terminals.filter((t) => !t.deletesAt).length, products } };
  }

  // Everything the administration lists: what is switched off too (it can be switched back on) and what can be recovered.
  async function list({ companyId }) {
    const scoped = requireCompanyId(companyId);
    const visible = { OR: [{ deletesAt: null }, { deletesAt: { gt: now() } }] };
    const orderBy = [{ enabled: "desc" }, { name: "asc" }];
    const [outlets, terminals, methods] = await Promise.all([
      prisma.posOutlet.findMany({ where: { companyId: scoped, ...visible }, orderBy }),
      prisma.posTerminal.findMany({ where: { companyId: scoped, ...visible, outlet: { deletesAt: null } }, orderBy }),
      prisma.posPaymentMethod.findMany({ where: { companyId: scoped, ...visible }, orderBy }),
    ]);
    const alive = (rows) => rows.filter((r) => !r.deletesAt);
    const deleted = Object.entries({ outlets, terminals, "payment-methods": methods })
      .flatMap(([kind, rows]) => rows.filter((r) => r.deletesAt).map((r) => ({ kind, id: r.id, name: r.name, deletesAt: r.deletesAt, outletId: r.outletId ?? null })));
    return { outlets: alive(outlets), terminals: alive(terminals), paymentMethods: alive(methods), deleted };
  }

  async function preview({ companyId, kind, id }) {
    const scoped = requireCompanyId(companyId);
    const row = await find(prisma, scoped, kind, id);
    return { name: row.name, graceDays: GRACE_DAYS, ...(await assess(prisma, scoped, kind, row)) };
  }

  // The branch's merchandise is still the company's: it goes to "Sin asignar", from where it can be given to another branch.
  async function releaseStock(tx, companyId, actorId, outlet) {
    const rows = await tx.catalogStockBalance.findMany({ where: { companyId, outletId: outlet.id, quantity: { not: 0 } } });
    if (!rows.length) return 0;
    await stock.lockItems(tx, companyId, rows);
    // Read again under the locks: a sale may have moved it meanwhile.
    const locked = await tx.catalogStockBalance.findMany({ where: { id: { in: rows.map((r) => r.id) }, quantity: { not: 0 } } });
    const stamp = now().getTime();
    for (const b of locked) {
      const move = { companyId, actorId, productId: b.productId, variantId: b.variantId, sourceType: "MANUAL_ADJUSTMENT", sourceId: outlet.id, reason: `Sucursal eliminada: ${outlet.name}` };
      await stock.move(tx, { ...move, outletId: outlet.id, delta: b.quantity.neg(), operationKey: `outlet-removal:${stamp}:${b.id}:from` });
      await stock.move(tx, { ...move, outletId: null, delta: b.quantity, operationKey: `outlet-removal:${stamp}:${b.id}:to` });
    }
    return locked.length;
  }

  async function remove({ companyId, actorId, kind, id, immediate = false, confirmation = "" }) {
    const scoped = requireCompanyId(companyId);
    const { model, entity, action } = kindOf(kind);
    try {
      return await prisma.$transaction(async (tx) => {
        await commands.lock(tx, `pos-removal:${scoped}`);
        // Opening a till takes this same lock, so none opens while its branch or register is being deleted.
        const first = await find(tx, scoped, kind, id);
        const tills = kind === "outlets" ? (await tx.posTerminal.findMany({ where: { companyId: scoped, outletId: id }, select: { id: true } })).map((t) => t.id) : kind === "terminals" ? [id] : [];
        for (const till of tills.sort()) await commands.lock(tx, `terminal:${scoped}:${till}`);
        if (immediate && confirmation.trim() !== first.name.trim()) throw new PosServiceError("Escribe el nombre tal como aparece para eliminarlo ahora.", 400);
        if (first.deletesAt && !immediate) return first;
        let moved = 0;
        if (!first.deletesAt) {
          const { blockers } = await assess(tx, scoped, kind, first);
          if (blockers.length) throw new PosServiceError(blockers.join(" "), 409);
          if (kind === "outlets") moved = await releaseStock(tx, scoped, actorId, first);
        }
        const deletesAt = immediate ? now() : new Date(now().getTime() + GRACE_DAYS * 86400000);
        const after = await tx[model].update({ where: { id }, data: { enabled: false, deletesAt } });
        await writeAudit(tx, { actorId, entityType: entity, entityId: id, action: `${action}.delete`, before: first, after, metadata: { immediate, productsReleased: moved } });
        return after;
      }, { timeout: 120000, maxWait: 10000 });
    } catch (err) {
      if (err?.name !== "PosServiceError" && err?.code && err?.status) throw new PosServiceError(err.message, err.status); // stock rules
      throw err;
    }
  }

  async function restore({ companyId, actorId, kind, id }) {
    const scoped = requireCompanyId(companyId);
    const { model, entity, action } = kindOf(kind);
    const before = await find(prisma, scoped, kind, id);
    if (!before.deletesAt) return before;
    if (kind === "terminals" && await prisma.posOutlet.count({ where: { id: before.outletId, deletesAt: { not: null } } })) {
      throw new PosServiceError("Su sucursal también está eliminada. Recupérala primero.", 409);
    }
    const after = await prisma[model].update({ where: { id }, data: { enabled: true, deletesAt: null } });
    await writeAudit(prisma, { actorId, entityType: entity, entityId: id, action: `${action}.restore`, before, after });
    return after;
  }

  return { list, preview, remove, restore };
}
