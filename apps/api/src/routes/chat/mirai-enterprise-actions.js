// MirAI 3.0 enterprise expansion: single-record write actions that REUSE existing services.
//   - Own actions call the same services the HTTP routes use (inventory, comments, files, native Purchases/Fleet provider).
//   - Bridged actions wrap an MCP adapter action (prepare/guard/revision/execute) in-process: no HTTP, no second validator.
// Every action goes through the existing persistent proposal flow (prepare never writes; the person confirms on a card;
// confirm re-checks module + permission, claims atomically, audits). On top of that, each action here:
//   - re-reads the caller's live permissions (createMcpAccess, uncached) in prepare AND execute,
//   - records a version of the target in the proposal and refuses to execute when it moved (no silent overwrite),
//   - stops with a question when a name matches several records (never picks one),
//   - never deletes, never touches money approval, permissions or configuration.
// Nothing here is enabled by default: see mirai-write-policy.js (STAGED_ACTIONS) and mirai-enterprise-catalog.js.
import { z } from "zod";
import { createMcpAccess } from "../../mcp/access.js";
import { createInventoryService } from "../../services/inventory-service.js";
import { createInventoryAccess } from "../../services/inventory-access.js";
import { canWriteArea } from "../../services/inventory-scope.js";
import { itemSubject, itemMeta } from "../../services/capabilities/inventory-actions.js";
import { createCommentsService } from "../../services/comments-service.js";
import { createFilesService } from "../../services/files-service.js";
import { createFilesFolders } from "../../services/files/folders.js";
import { createNativeDomainProvider } from "../../services/intelligence/native-domain-provider.js";
import { fingerprint } from "../../mcp/domain-runtime.js";
import { parameterSchema } from "../../mcp/contracts.js";
import { transactionClient, wire } from "../../mcp/state.js";
import { miraiBinding } from "./mirai-execution-scope.js";

const STALE = "El registro cambio despues de preparar la propuesta. Pidelo de nuevo para ver los valores actuales.";
const uuid = z.string().uuid();
const text = (max) => z.string().trim().min(1).max(max);
const day = z.iso.date();
const iso = (d) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d)); // eslint-disable-line no-restricted-syntax -- versions compare instants, not local dates
const zodMessage = (e) => `Parametros invalidos: ${e.issues.slice(0, 3).map((i) => `${i.path.join(".") || "valor"}: ${i.message}`).join("; ")}`;

export const failure = (error) => (error?.issues ? zodMessage(error) : String(error?.message ?? error).slice(0, 300));

// Live access of the actor for one action. Uncached on purpose: a revoked permission must stop the next prepare/execute.
async function accessFor(prisma, actx, def) {
  const access = createMcpAccess(prisma);
  const a = await access.company(actx.actorAuthUserId, actx.companyId, def.permission);
  await access.module(a, def.moduleKey);
  const domain = def.moduleKey.slice(6);
  const scopes = [`${domain}:read`, `${domain}:write`, "contacts:write", "hr:read", "inventory:read"];
  return { ...a, actorProfile: a.profile, mcpIdentity: miraiBinding(actx) ?? { ownerId: actx.actorAuthUserId, grantId: null, companyId: actx.companyId },
    mcpScopes: scopes, readScopes: scopes, writeScopes: scopes, assertModule: (key) => access.module(a, key) };
}

// plan(args, ctx) -> { input, targetId?, preview, version? } | { error }; run(input, ctx) -> { id, summary, link }
function define(prisma, def, { schema, plan, run, version = null }) {
  return {
    key: def.key, moduleKey: def.moduleKey, operation: def.operation, label: def.label, permission: def.permission,
    description: def.description, parameters: z.toJSONSchema(schema, { io: "input" }),
    async prepare(args, actx) {
      const parsed = schema.safeParse(args ?? {});
      if (!parsed.success) return { error: zodMessage(parsed.error) };
      try {
        const ctx = await accessFor(prisma, actx, def);
        const out = await plan(parsed.data, ctx);
        if (!out || out.error) return out ?? { error: "No se pudo preparar la accion." };
        const v = version && out.targetId ? await version(ctx, out.input) : null;
        return { ...out, input: v == null ? out.input : { ...out.input, __v: v } };
      } catch (error) { return { error: failure(error) }; }
    },
    async execute(input, actx) {
      const { __v, ...rest } = input;
      const ctx = await accessFor(prisma, actx, def);
      if (version && __v != null && (await version(ctx, rest)) !== __v) throw new Error(STALE);
      return run(rest, ctx);
    },
  };
}

const PROJECT_PARAMS = (update) => ({ type: "object", required: update ? ["projectId", "data"] : ["data"], properties: { ...(update ? { projectId: { type: "string" } } : {}), data: { type: "object", properties: { name: { type: "string" }, description: { type: "string" }, color: { type: "string" }, icon: { type: "string" } } } } });

// ---- bridge: MCP adapter action -> MirAI action -------------------------------------------------------------------------
function bridge(prisma, getRegistry, def, mcpKey, parameters) {
  const lookup = (db) => { const adapter = getRegistry().create(def.moduleKey, db); return { adapter, definition: adapter.actions.find((a) => a.key === mcpKey) }; };
  async function prepareFresh(db, args, ctx) {
    const { adapter, definition } = lookup(db);
    if (!definition) throw new Error("Operacion no disponible.");
    if (definition.readPermission && !ctx.can(definition.readPermission)) throw new Error("Se requiere permiso de lectura para revisar el recurso.");
    const input = (definition.inputSchema ?? parameterSchema(definition.parameters)).parse(args);
    if (adapter.guard) await adapter.guard(definition, input, ctx);
    const prepared = await definition.prepare(input, ctx);
    if (!prepared || prepared.error) throw new Error(prepared?.error ?? "Datos o relaciones invalidos.");
    return { ...prepared, revision: adapter.revision ? await adapter.revision(definition, prepared, ctx) : null, definition };
  }
  return {
    key: def.key, moduleKey: def.moduleKey, operation: def.operation, label: def.label, permission: def.permission, description: def.description,
    parameters,
    async prepare(args, actx) {
      try {
        const ctx = await accessFor(prisma, actx, def);
        const p = await prepareFresh(prisma, args ?? {}, ctx);
        return { input: { __args: args ?? {}, __fp: fingerprint({ input: p.input, revision: p.revision, preview: p.preview }) }, targetId: p.targetId ?? null, preview: p.preview };
      } catch (error) { return { error: failure(error) }; }
    },
    async execute(input, actx) {
      const ctx = await accessFor(prisma, actx, def);
      return prisma.$transaction(async (tx) => {
        const db = transactionClient(tx), dctx = { ...ctx, prisma: db };
        await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp:${def.moduleKey}:${actx.companyId}`}, 0))::text AS locked`;
        const fresh = await prepareFresh(db, input.__args, dctx);
        if (fingerprint({ input: fresh.input, revision: fresh.revision, preview: fresh.preview }) !== input.__fp) throw new Error(STALE);
        const result = wire(await fresh.definition.execute(fresh.input, dctx));
        return { id: result?.id ?? fresh.targetId ?? null, summary: `${def.label}: hecho.`, result };
      }, { timeout: 30000 });
    },
  };
}

export function createEnterpriseModules({ prisma, getRegistry }) {
  const inventory = createInventoryService({ prisma });
  const comments = createCommentsService({ prisma });
  const files = createFilesService({ prisma, supabaseAdmin: null });
  const folders = createFilesFolders({ prisma, filesService: files, people: null });
  const inventoryAccess = createInventoryAccess({ prisma });
  const activeContext = (ctx) => ({ companyId: ctx.companyId, profileId: ctx.actorProfileId, isAdmin: ctx.isAdmin, permissionSet: ctx.permissionSet });
  const inv = (key, operation, label, permission, description) => ({ key, moduleKey: "runly.inventory", operation, label, permission, description });

  // Item the actor may WRITE (area scope enforced like the HTTP routes; outside the scope = "not found").
  async function writableItem(ctx, itemId) {
    const scope = await inventoryAccess.scopeFor({ companyId: ctx.companyId, actorId: ctx.actorProfileId });
    const item = await inventory.getItem(itemId, ctx.companyId, scope).catch(() => null);
    if (!item) throw new Error("No encontre ese equipo. Usa inventory_search para obtener su itemId.");
    if (!canWriteArea(scope, item.areaId ?? null)) throw new Error("No tienes permiso de edicion en el area de ese equipo.");
    return item;
  }
  const itemVersion = async (ctx, input) => iso((await prisma.invItem.findFirst({ where: { id: input.itemId, companyId: ctx.companyId, enabled: true }, select: { updatedAt: true } }))?.updatedAt);
  // Visible, same-company file (the files service applies company + access rules); name read separately.
  async function visibleFile(ctx, fileId) {
    const [found] = await files.getCompanyAssets({ authUserId: ctx.actorAuthUserId, activeContext: activeContext(ctx), fileIds: [fileId] });
    return found ? prisma.fileAsset.findUnique({ where: { id: fileId }, select: { id: true, originalName: true } }) : null;
  }
  const itemLink = (id) => `/app/m/runly.inventory/inventory/${id}`;

  async function employee(ctx, { employeeId, employee: name }) {
    if (employeeId) {
      const row = await prisma.hrEmployee.findFirst({ where: { id: employeeId, companyId: ctx.companyId, enabled: true }, select: { id: true, firstName: true, lastName: true } });
      if (!row) throw new Error("No encontre a ese colaborador.");
      return row;
    }
    if (!name) throw new Error("Indica el colaborador (employeeId o nombre).");
    const tokens = name.split(/\s+/).filter(Boolean).slice(0, 4);
    const rows = await prisma.hrEmployee.findMany({ where: { companyId: ctx.companyId, enabled: true, AND: tokens.map((t) => ({ OR: [{ firstName: { contains: t, mode: "insensitive" } }, { lastName: { contains: t, mode: "insensitive" } }, { employeeCode: { equals: t, mode: "insensitive" } }] })) }, select: { id: true, firstName: true, lastName: true }, take: 6 });
    if (!rows.length) throw new Error(`No encontre a ningun colaborador como "${name}".`);
    if (rows.length > 1) throw new Error(`Hay varios colaboradores que coinciden: ${rows.map((r) => `${r.firstName} ${r.lastName}`).join(", ")}. Pregunta cual.`);
    return rows[0];
  }
  const fullName = (e) => `${e.firstName} ${e.lastName}`.trim();

  const customFieldSet = define(prisma, inv("inventory.item.custom_field.set", "update", "Campo personalizado de equipo", "inventory.item.update", "Asigna el valor de UN campo personalizado de UN equipo existente. field es la etiqueta o clave del campo; value el nuevo valor (null lo vacia). Requiere itemId de inventory_search."), {
    schema: z.strictObject({ itemId: uuid, field: text(100), value: z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]) }),
    version: itemVersion,
    async plan({ itemId, field, value }, ctx) {
      const item = await writableItem(ctx, itemId);
      const needle = field.toLowerCase();
      const rows = await prisma.invCustomField.findMany({ where: { companyId: ctx.companyId, enabled: true }, select: { id: true, label: true, fieldKey: true, fieldType: true, options: true } });
      const hits = rows.filter((r) => r.id === field || r.fieldKey.toLowerCase() === needle || r.label.toLowerCase() === needle);
      if (!hits.length) return { error: `No existe el campo personalizado "${field}".` };
      if (hits.length > 1) return { error: `Hay varios campos que coinciden: ${hits.map((h) => h.label).join(", ")}.` };
      const def = hits[0], v = value == null ? null : String(value);
      if (v != null && def.fieldType === "number" && !Number.isFinite(Number(v))) return { error: `El campo "${def.label}" es numerico.` };
      if (v != null && def.fieldType === "select" && Array.isArray(def.options) && !def.options.map(String).includes(v)) return { error: `Valor no permitido para "${def.label}". Opciones: ${def.options.join(", ")}.` };
      const before = (await prisma.invCustomFieldValue.findFirst({ where: { itemId, fieldId: def.id }, select: { value: true } }))?.value ?? null;
      if (before === v) return { error: "El campo ya tiene ese valor." };
      return { input: { itemId, fieldId: def.id, value: v }, targetId: itemId, preview: { ...itemMeta(item), title: "Campo personalizado", fields: [...itemSubject(item), { label: def.label, before: before ?? "(vacio)", value: v ?? "(vacio)" }] } };
    },
    async run({ itemId, fieldId, value }, ctx) {
      await writableItem(ctx, itemId);
      const item = await inventory.updateItem(itemId, { customValues: [{ fieldId, value }] }, ctx.companyId, { actorAuthId: ctx.actorAuthUserId });
      return { id: item.id, summary: `Campo actualizado en ${item.name}.`, link: itemLink(item.id) };
    },
  });

  const assign = define(prisma, inv("inventory.item.assign", "update", "Asignar equipo", "inventory.assignment.manage", "Asigna UN equipo a un colaborador (responsable). employee es el nombre o codigo; employeeId si ya lo tienes."), {
    schema: z.strictObject({ itemId: uuid, employee: text(120).optional(), employeeId: uuid.optional(), notes: z.string().trim().max(2000).optional() }),
    version: itemVersion,
    async plan(a, ctx) {
      const item = await writableItem(ctx, a.itemId), person = await employee(ctx, a);
      if (await prisma.invAssignment.findFirst({ where: { itemId: a.itemId, returnedAt: null }, select: { id: true } })) return { error: "El equipo ya esta asignado. Registra primero su devolucion." };
      return { input: { itemId: a.itemId, employeeId: person.id, notes: a.notes ?? null }, targetId: a.itemId, preview: { ...itemMeta(item), title: "Asignar equipo", fields: [...itemSubject(item), { label: "Responsable", value: fullName(person) }, ...(a.notes ? [{ label: "Notas", value: a.notes }] : [])] } };
    },
    async run({ itemId, employeeId, notes }, ctx) {
      await writableItem(ctx, itemId);
      await inventory.assignItem(itemId, employeeId, ctx.actorAuthUserId, notes ?? undefined, ctx.companyId);
      return { id: itemId, summary: "Equipo asignado.", link: itemLink(itemId) };
    },
  });

  const giveBack = define(prisma, inv("inventory.item.return", "update", "Devolver equipo", "inventory.assignment.manage", "Registra la devolucion de UN equipo asignado."), {
    schema: z.strictObject({ itemId: uuid, notes: z.string().trim().max(2000).optional() }),
    version: itemVersion,
    async plan(a, ctx) {
      const item = await writableItem(ctx, a.itemId);
      const open = await prisma.invAssignment.findFirst({ where: { itemId: a.itemId, returnedAt: null }, include: { employee: { select: { firstName: true, lastName: true } } } });
      if (!open) return { error: "El equipo no esta asignado." };
      return { input: { itemId: a.itemId, notes: a.notes ?? null }, targetId: a.itemId, preview: { ...itemMeta(item), title: "Devolver equipo", fields: [...itemSubject(item), { label: "Responsable actual", value: fullName(open.employee ?? { firstName: "", lastName: "" }) }] } };
    },
    async run({ itemId, notes }, ctx) {
      await writableItem(ctx, itemId);
      await inventory.returnItem(itemId, ctx.actorAuthUserId, notes ?? undefined, ctx.companyId);
      return { id: itemId, summary: "Devolucion registrada.", link: itemLink(itemId) };
    },
  });

  const comment = define(prisma, inv("inventory.item.comment", "create", "Comentar equipo", "inventory.item.read", "Agrega un comentario (observacion) a UN equipo."), {
    schema: z.strictObject({ itemId: uuid, comment: text(2000).regex(/^(?!.*(?:@\[|<@))[\s\S]*$/, "Sin menciones") }),
    async plan(a, ctx) {
      const item = await writableItem(ctx, a.itemId);
      return { input: a, targetId: a.itemId, preview: { ...itemMeta(item), title: "Comentar equipo", fields: [...itemSubject(item), { label: "Comentario", value: a.comment }] } };
    },
    async run({ itemId, comment: body }, ctx) {
      const row = await comments.createComment("InvItem", itemId, ctx.actorAuthUserId, body, ctx.companyId);
      return { id: row.id, summary: "Comentario agregado.", link: itemLink(itemId) };
    },
  });

  const attachFile = define(prisma, inv("inventory.item.file.attach", "update", "Adjuntar evidencia a equipo", "inventory.item.update", "Relaciona un archivo YA existente (fileId de la busqueda de archivos) con UN equipo como evidencia."), {
    schema: z.strictObject({ itemId: uuid, fileId: uuid, label: z.string().trim().max(120).optional() }),
    version: itemVersion,
    async plan(a, ctx) {
      const item = await writableItem(ctx, a.itemId);
      const file = await visibleFile(ctx, a.fileId);
      if (!file) return { error: "No encontre ese archivo o no tienes acceso." };
      if (await prisma.invItemFile.findFirst({ where: { itemId: a.itemId, fileAssetId: a.fileId }, select: { id: true } })) return { error: "Ese archivo ya esta relacionado con el equipo." };
      return { input: a, targetId: a.itemId, preview: { ...itemMeta(item), title: "Adjuntar evidencia", fields: [...itemSubject(item), { label: "Archivo", value: file.originalName ?? a.fileId }] } };
    },
    async run({ itemId, fileId, label }, ctx) {
      await writableItem(ctx, itemId);
      if (!(await visibleFile(ctx, fileId))) throw new Error("No encontre ese archivo o no tienes acceso.");
      await inventory.addItemFile(itemId, fileId, ctx.companyId, label);
      return { id: itemId, summary: "Evidencia relacionada.", link: itemLink(itemId) };
    },
  });

  // ---- Purchases / Fleet over the shared native provider (same validation, workflow gates and economic mode as MCP) ----
  const purchases = createNativeDomainProvider({ prisma, domain: "purchases" });
  const fleet = createNativeDomainProvider({ prisma, domain: "fleet" });
  const line = z.strictObject({ description: text(500), quantity: z.number().positive().optional(), unit: z.string().max(20).optional(), unitAmount: z.number().min(0).optional(), taxRate: z.number().min(0).optional() });
  async function supplier(ctx, { supplierId, supplier: name }) {
    if (supplierId) {
      const row = await prisma.contact.findFirst({ where: { id: supplierId, companyId: ctx.companyId, enabled: true }, select: { id: true, name: true } });
      if (!row) throw new Error("No encontre a ese proveedor.");
      return row;
    }
    if (!name) return null;
    const rows = await prisma.contact.findMany({ where: { companyId: ctx.companyId, enabled: true, name: { contains: name, mode: "insensitive" } }, select: { id: true, name: true }, take: 6 });
    const exact = rows.filter((r) => r.name.toLowerCase() === name.toLowerCase());
    const pick = exact.length ? exact : rows;
    if (!pick.length) throw new Error(`No encontre al proveedor "${name}".`);
    if (pick.length > 1) throw new Error(`Hay varios proveedores que coinciden: ${pick.map((r) => r.name).join(", ")}. Pregunta cual.`);
    return pick[0];
  }
  const orderVersion = async (ctx, input) => { const o = await prisma.purchaseOrder.findFirst({ where: { id: input.orderId, companyId: ctx.companyId }, select: { updatedAt: true } }); return iso(o?.updatedAt); };

  const orderCreate = define(prisma, { key: "purchases.order.create", moduleKey: "runly.purchases", operation: "create", label: "Crear orden de compra", permission: "purchases.order.create", description: "Crea una orden de compra EN BORRADOR (no la emite ni paga). supplier es el nombre del proveedor; lines las partidas." }, {
    schema: z.strictObject({ supplier: text(200).optional(), supplierId: uuid.optional(), lines: z.array(line).min(1).max(50), expectedDate: day.optional(), notes: z.string().trim().max(2000).optional(), reference: z.string().trim().max(200).optional() }),
    async plan(a, ctx) {
      const sup = await supplier(ctx, a);
      const raw = { ...(sup ? { supplierId: sup.id } : {}), lines: a.lines, ...(a.expectedDate ? { expectedDate: a.expectedDate } : {}), ...(a.notes ? { notes: a.notes } : {}), ...(a.reference ? { reference: a.reference } : {}) };
      const { data } = await purchases.validate(ctx, "orders", "create", raw, null);
      return { input: { raw, data }, preview: { title: "Crear orden de compra (borrador)", fields: [{ label: "Proveedor", value: sup?.name ?? "(sin proveedor)" }, ...a.lines.map((l, i) => ({ label: `Partida ${i + 1}`, value: `${l.description}${l.quantity ? ` x ${l.quantity}` : ""}` })), ...(a.expectedDate ? [{ label: "Fecha esperada", value: a.expectedDate }] : [])] } };
    },
    async run({ raw }, ctx) {
      const { data } = await purchases.validate(ctx, "orders", "create", raw, null);
      const order = await purchases.execute(ctx, "orders", "create", data, null, []);
      return { id: order.id, summary: `Orden de compra ${order.number ?? ""} creada en borrador.`.replace("  ", " "), link: `/app/m/runly.purchases/purchases/orders/${order.id}` };
    },
  });

  const orderUpdate = define(prisma, { key: "purchases.order.update", moduleKey: "runly.purchases", operation: "update", label: "Actualizar orden de compra", permission: "purchases.order.update", description: "Edita una orden de compra en BORRADOR (fechas, notas, proveedor, partidas). Las ordenes emitidas no se editan aqui." }, {
    schema: z.strictObject({ orderId: uuid, supplier: text(200).optional(), supplierId: uuid.optional(), lines: z.array(line).min(1).max(50).optional(), expectedDate: day.optional(), notes: z.string().trim().max(2000).optional() }),
    version: orderVersion,
    async plan(a, ctx) {
      const current = await prisma.purchaseOrder.findFirst({ where: { id: a.orderId, companyId: ctx.companyId } });
      if (!current) return { error: "No encontre esa orden de compra." };
      const sup = a.supplier || a.supplierId ? await supplier(ctx, a) : null;
      const raw = { ...(sup ? { supplierId: sup.id } : {}), ...(a.lines ? { lines: a.lines } : {}), ...(a.expectedDate ? { expectedDate: a.expectedDate } : {}), ...(a.notes ? { notes: a.notes } : {}) };
      if (!Object.keys(raw).length) return { error: "No indicaste ningun cambio." };
      await purchases.validate(ctx, "orders", "update", raw, current);
      return { input: { orderId: a.orderId, raw }, targetId: a.orderId, preview: { title: "Actualizar orden de compra", fields: [{ label: "Orden", value: current.number ?? a.orderId }, ...Object.entries(raw).map(([k, v]) => ({ label: k, value: typeof v === "object" ? JSON.stringify(v) : String(v) }))] } };
    },
    async run({ orderId, raw }, ctx) {
      const current = await prisma.purchaseOrder.findFirst({ where: { id: orderId, companyId: ctx.companyId } });
      const { data } = await purchases.validate(ctx, "orders", "update", raw, current);
      await purchases.execute(ctx, "orders", "update", data, orderId, []);
      return { id: orderId, summary: "Orden de compra actualizada.", link: `/app/m/runly.purchases/purchases/orders/${orderId}` };
    },
  });

  // Lines of a DRAFT order go back through the same validated update (replaceLines) so totals, gates and economic mode are the service's.
  const lineIn = line.extend({ itemKind: z.enum(["GOODS", "SERVICE"]).optional() });
  const asInput = (l) => ({ description: l.description, quantity: Number(l.quantity), unit: l.unit ?? undefined, unitAmount: Number(l.unitAmount ?? 0), taxRate: Number(l.taxRate ?? 0), itemKind: l.itemKind ?? "GOODS", ...(l.inventoryCategoryId ? { categoryId: l.inventoryCategoryId } : {}) });
  const orderLines = (ctx, orderId) => prisma.purchaseLine.findMany({ where: { companyId: ctx.companyId, ownerType: "PURCHASE_ORDER", ownerId: orderId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  async function draftOrder(ctx, orderId) {
    const current = await prisma.purchaseOrder.findFirst({ where: { id: orderId, companyId: ctx.companyId } });
    if (!current) throw new Error("No encontre esa orden de compra.");
    if (current.status !== "DRAFT") throw new Error("Solo se editan partidas de ordenes en borrador; esta orden ya fue emitida o cerrada.");
    return current;
  }
  const lineText = (l) => `${l.description}${l.quantity ? ` x ${l.quantity}${l.unit ? ` ${l.unit}` : ""}` : ""}${l.unitAmount != null ? ` a ${l.unitAmount}` : ""}`;
  async function saveLines(ctx, orderId, lines) {
    const current = await draftOrder(ctx, orderId);
    const raw = { lines };
    const { data } = await purchases.validate(ctx, "orders", "update", raw, current);
    await purchases.execute(ctx, "orders", "update", data, orderId, []);
  }
  const orderLineAdd = define(prisma, { key: "purchases.order.line.add", moduleKey: "runly.purchases", operation: "update", label: "Agregar partidas a orden de compra", permission: "purchases.order.update", description: "Agrega una o varias partidas al FINAL de una orden de compra en BORRADOR, sin tocar las existentes. No emite, recibe ni paga." }, {
    schema: z.strictObject({ orderId: uuid, lines: z.array(lineIn).min(1).max(50) }),
    version: orderVersion,
    async plan(a, ctx) {
      const current = await draftOrder(ctx, a.orderId), existing = (await orderLines(ctx, a.orderId)).map(asInput);
      if (existing.length + a.lines.length > 200) return { error: "La orden excederia 200 partidas." };
      await purchases.validate(ctx, "orders", "update", { lines: [...existing, ...a.lines.map(asInput)] }, current);
      return { input: { orderId: a.orderId, add: a.lines }, targetId: a.orderId, preview: { title: "Agregar partidas (borrador)", fields: [{ label: "Orden", value: current.number }, { label: "Partidas actuales", value: String(existing.length) }, ...a.lines.map((l, i) => ({ label: `Nueva ${i + 1}`, value: lineText(l) }))] } };
    },
    async run({ orderId, add }, ctx) {
      const existing = (await orderLines(ctx, orderId)).map(asInput);
      await saveLines(ctx, orderId, [...existing, ...add.map(asInput)]);
      return { id: orderId, summary: `${add.length} partida(s) agregada(s) a la orden.`, link: `/app/m/runly.purchases/purchases/orders/${orderId}` };
    },
  });

  const orderLineUpdate = define(prisma, { key: "purchases.order.line.update", moduleKey: "runly.purchases", operation: "update", label: "Modificar partida de orden de compra", permission: "purchases.order.update", description: "Cambia cantidad, unidad, precio unitario, tasa de impuesto o descripcion de UNA partida (lineNumber de purchases_order_detail) de una orden en BORRADOR." }, {
    schema: z.strictObject({ orderId: uuid, lineNumber: z.number().int().min(1).max(200), description: text(500).optional(), quantity: z.number().positive().optional(), unit: z.string().max(20).optional(), unitAmount: z.number().min(0).optional(), taxRate: z.number().min(0).max(1).optional() }),
    version: orderVersion,
    async plan(a, ctx) {
      const current = await draftOrder(ctx, a.orderId), rows = await orderLines(ctx, a.orderId), target = rows[a.lineNumber - 1];
      if (!target) return { error: `La orden tiene ${rows.length} partida(s); no existe la numero ${a.lineNumber}.` };
      const changes = Object.fromEntries(["description", "quantity", "unit", "unitAmount", "taxRate"].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
      if (!Object.keys(changes).length) return { error: "No indicaste ningun cambio." };
      const before = asInput(target), after = { ...before, ...changes };
      await purchases.validate(ctx, "orders", "update", { lines: rows.map((r, i) => (i === a.lineNumber - 1 ? after : asInput(r))) }, current);
      return { input: { orderId: a.orderId, lineId: target.id, changes }, targetId: a.orderId, preview: { title: "Modificar partida (borrador)", fields: [{ label: "Orden", value: current.number }, { label: `Partida ${a.lineNumber}`, before: lineText(before), value: lineText(after) }] } };
    },
    async run({ orderId, lineId, changes }, ctx) {
      const rows = await orderLines(ctx, orderId);
      if (!rows.some((r) => r.id === lineId)) throw new Error(STALE);
      await saveLines(ctx, orderId, rows.map((r) => (r.id === lineId ? { ...asInput(r), ...changes } : asInput(r))));
      return { id: orderId, summary: "Partida actualizada.", link: `/app/m/runly.purchases/purchases/orders/${orderId}` };
    },
  });

  const vehicleSubject = (v) => [{ label: "Vehiculo", value: v.plate }, [v.brand, v.modelName, v.year].filter(Boolean).join(" ") && { label: "Modelo", value: [v.brand, v.modelName, v.year].filter(Boolean).join(" ") }, v.color && { label: "Color", value: v.color }].filter(Boolean).map((f) => ({ ...f, subject: true }));
  async function vehicle(ctx, { vehicleId, plate }) {
    const row = await prisma.fleetVehicle.findFirst({ where: { companyId: ctx.companyId, enabled: true, ...(vehicleId ? { id: vehicleId } : { plate: { equals: plate ?? "", mode: "insensitive" } }) }, select: { id: true, plate: true, brand: true, modelName: true, year: true, color: true } });
    if (!row) throw new Error("No encontre ese vehiculo (usa vehicleId o la placa exacta).");
    return row;
  }
  const fleetReport = (def, build) => define(prisma, { moduleKey: "runly.fleet", operation: "create", permission: "fleet.reports.create", ...def }, {
    schema: build.schema,
    async plan(a, ctx) {
      const v = await vehicle(ctx, a);
      const raw = build.raw(a, v);
      const { data } = await fleet.validate(ctx, "reports", "create", raw, null);
      return { input: { raw, data }, targetId: v.id, preview: { entity: { type: "vehicle", id: v.id }, link: `/app/m/runly.fleet/vehicles/${v.id}`, title: def.label, fields: [...vehicleSubject(v), ...build.fields(a)] } };
    },
    async run({ raw }, ctx) {
      const { data } = await fleet.validate(ctx, "reports", "create", raw, null);
      const report = await fleet.execute(ctx, "reports", "create", data, null);
      return { id: report.id, summary: `${def.label} registrado (borrador).`, link: `/app/m/runly.fleet` };
    },
  });
  const vehicleRef = { vehicleId: uuid.optional(), plate: text(30).optional() };
  const mileage = fleetReport({ key: "fleet.vehicle.mileage.log", label: "Registrar kilometraje", description: "Registra el kilometraje actual de un vehiculo como reporte en borrador. Indica vehicleId o la placa exacta." }, {
    schema: z.strictObject({ ...vehicleRef, odometerKm: z.number().int().min(0), date: day, notes: z.string().trim().max(2000).optional() }),
    raw: (a, v) => ({ report_type: "other", vehicle_id: v.id, title: `Kilometraje ${a.odometerKm} km`, report_date: a.date, odometer_km: a.odometerKm, other_category_label: "Kilometraje", ...(a.notes ? { notes: a.notes } : {}) }),
    fields: (a) => [{ label: "Kilometraje", value: `${a.odometerKm} km` }, { label: "Fecha", value: a.date }],
  });
  const maintenance = fleetReport({ key: "fleet.maintenance.log", label: "Registrar mantenimiento", description: "Registra un mantenimiento de un vehiculo como reporte en borrador. Requiere subtype y fecha o kilometraje del proximo servicio." }, {
    schema: z.strictObject({ ...vehicleRef, subtype: z.enum(["preventive", "corrective", "inspection", "alignment", "oil_change", "tire_service", "other"]), title: text(200), date: day, odometerKm: z.number().int().min(0).optional(), nextServiceDate: day.optional(), nextServiceOdometer: z.number().int().min(0).optional(), notes: z.string().trim().max(2000).optional() }),
    raw: (a, v) => ({ report_type: "maintenance", vehicle_id: v.id, title: a.title, report_date: a.date, maintenance_subtype: a.subtype, ...(a.odometerKm != null ? { odometer_km: a.odometerKm } : {}), ...(a.nextServiceDate ? { next_service_date: a.nextServiceDate } : {}), ...(a.nextServiceOdometer != null ? { next_service_odometer: a.nextServiceOdometer } : {}), ...(a.notes ? { notes: a.notes } : {}) }),
    fields: (a) => [{ label: "Mantenimiento", value: `${a.title} (${a.subtype})` }, { label: "Fecha", value: a.date }, ...(a.nextServiceDate ? [{ label: "Proximo servicio", value: a.nextServiceDate }] : [])],
  });

  // ---- Projects: task comment (shared comments service) ----------------------------------------------------------------
  const taskComment = define(prisma, { key: "projects.task.comment", moduleKey: "runly.projects", operation: "create", label: "Comentar tarea", permission: "projects.task.read", description: "Agrega un comentario a UNA tarea existente (taskId de la busqueda de tareas)." }, {
    schema: z.strictObject({ taskId: uuid, comment: text(2000).regex(/^(?!.*(?:@\[|<@))[\s\S]*$/, "Sin menciones") }),
    async plan(a, ctx) {
      const task = await prisma.task.findFirst({ where: { id: a.taskId, project: { companyId: ctx.companyId, OR: [{ ownerId: ctx.actorProfileId }, { members: { some: { userId: ctx.actorProfileId } } }] } }, select: { id: true, title: true } });
      if (!task) return { error: "No encontre esa tarea." };
      return { input: a, targetId: a.taskId, preview: { title: "Comentar tarea", fields: [{ label: "Tarea", value: task.title }, { label: "Comentario", value: a.comment }] } };
    },
    async run({ taskId, comment: body }, ctx) {
      const row = await comments.createComment("Task", taskId, ctx.actorAuthUserId, body, ctx.companyId);
      return { id: row.id, summary: "Comentario agregado a la tarea.", link: "/app/m/runly.projects" };
    },
  });

  // ---- Files: rename / create folder through the files services (their own admin/permission rules apply) ---------------
  const rename = define(prisma, { key: "files.file.rename", moduleKey: "runly.files", operation: "update", label: "Renombrar archivo", permission: "files.assets.update", description: "Cambia el nombre de UN archivo existente (fileId de la busqueda de archivos)." }, {
    schema: z.strictObject({ fileId: uuid, name: text(255) }),
    version: async (ctx, i) => iso((await prisma.fileAsset.findFirst({ where: { id: i.fileId, entityId: ctx.companyId }, select: { updatedAt: true } }))?.updatedAt),
    async plan(a, ctx) {
      const file = await visibleFile(ctx, a.fileId);
      if (!file) return { error: "No encontre ese archivo o no tienes acceso." };
      if (file.originalName === a.name) return { error: "El archivo ya tiene ese nombre." };
      return { input: a, targetId: a.fileId, preview: { title: "Renombrar archivo", fields: [{ label: "Archivo", before: file.originalName, value: a.name }] } };
    },
    async run({ fileId, name }, ctx) {
      const out = await files.rename({ authUserId: ctx.actorAuthUserId, activeContext: activeContext(ctx), id: fileId, originalName: name });
      return { id: out.id ?? fileId, summary: `Archivo renombrado a ${name}.`, link: "/app/m/runly.files" };
    },
  });
  const folderCreate = define(prisma, { key: "files.folder.create", moduleKey: "runly.files", operation: "create", label: "Crear carpeta", permission: "files.assets.create", description: "Crea una carpeta de archivos (privada por defecto), opcionalmente dentro de otra (parentId)." }, {
    schema: z.strictObject({ name: text(120), parentId: uuid.optional() }),
    async plan(a) { return { input: a, preview: { title: "Crear carpeta", fields: [{ label: "Nombre", value: a.name }] } }; },
    async run({ name, parentId }, ctx) {
      const out = await folders.create({ authUserId: ctx.actorAuthUserId, activeContext: activeContext(ctx), name, parentId: parentId ?? null });
      return { id: out.id, summary: `Carpeta ${out.name} creada.`, link: "/app/m/runly.files" };
    },
  });

  const own = (moduleKey, label, summary, actions) => ({ moduleKey, label, summary, tools: [], actions });
  const bridged = [
    bridge(prisma, getRegistry, { key: "projects.project.create", moduleKey: "runly.projects", operation: "create", label: "Crear proyecto", permission: "projects.project.create", description: "Crea un proyecto (name, description, color). Sin duplicar nombres." }, "projects.project.create", PROJECT_PARAMS(false)),
    bridge(prisma, getRegistry, { key: "projects.project.update", moduleKey: "runly.projects", operation: "update", label: "Actualizar proyecto", permission: "projects.project.update", description: "Edita un proyecto del que eres propietario (projectId y data)." }, "projects.project.update", PROJECT_PARAMS(true)),
    bridge(prisma, getRegistry, { key: "calendar.event.attendees.add", moduleKey: "runly.calendar", operation: "update", label: "Agregar participantes", permission: "calendar.events.update", description: "Agrega participantes (userProfileIds) a un evento propio o gestionado." }, "calendar.event.attendees.add", { type: "object", required: ["eventId", "userProfileIds"], properties: { eventId: { type: "string" }, userProfileIds: { type: "array", items: { type: "string" } } } }),
  ];
  return [
    own("runly.inventory", "Inventario", "", [customFieldSet, assign, giveBack, comment, attachFile]),
    own("runly.purchases", "Compras", "", [orderCreate, orderUpdate, orderLineAdd, orderLineUpdate]),
    own("runly.fleet", "Flota", "", [mileage, maintenance]),
    own("runly.projects", "Proyectos", "", [taskComment, bridged[0], bridged[1]]),
    own("runly.calendar", "Calendario", "", [bridged[2]]),
    own("runly.files", "Archivos", "Archivos y carpetas: renombrar, crear carpetas, relacionar con registros.", [rename, folderCreate]),
  ];
}

// Merge into the existing capability list. Module without a capability yet (files) gets a minimal one.
export function addEnterpriseActions(capabilities, deps) {
  for (const extra of createEnterpriseModules(deps)) {
    const existing = capabilities.find((c) => c.moduleKey === extra.moduleKey);
    if (existing) existing.actions = [...(existing.actions ?? []).filter((a) => !extra.actions.some((x) => x.key === a.key)), ...extra.actions];
    else capabilities.push(extra);
  }
  return capabilities;
}
