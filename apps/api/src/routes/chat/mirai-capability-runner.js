// MI02-A2: lets a MirAI turn discover and run authorized READ capabilities from the universal registry.
// Two tools only (find_capabilities, run_capability) so the tool list stays flat however large the catalog grows.
// Identity and company come from the authenticated turn context, never from model arguments. Execution reuses the
// MCP adapters' own read definitions in-process (no HTTP, no OAuth grant); the owning service still enforces its
// permissions. Writes, proposals, selections and intelligence-runtime tools are not reachable from here.
import { buildDiscoveryContext } from "../../services/intelligence/capability-context.js";
import { modelInputSchema } from "../../services/intelligence/capability-contract.js";
import { createMcpAccess } from "../../mcp/access.js";
import { parameterSchema } from "../../mcp/contracts.js";
import { wire } from "../../mcp/state.js";
import { allowedReadModules, refreshPolicy } from "./mirai-enterprise-catalog.js";
import { miraiBinding, selectionBoundAllowed } from "./mirai-execution-scope.js";

export const DEFAULT_READ_MODULES = ["runly.inventory", "runly.purchases", "runly.fleet", "runly.projects", "runly.files", "runly.contacts"];
const MAX_RESULT_CHARS = 6000;
const CANDIDATES = 5;

export const FIND_CAPABILITIES_DEF = { type: "function", function: {
  name: "find_capabilities",
  description: "Busca (maximo 5) consultas de solo lectura sobre los datos de la empresa que este usuario puede usar: inventarios, compras, vehiculos, proyectos y tareas, archivos, contactos. Usala antes de run_capability.",
  parameters: { type: "object", properties: { query: { type: "string", description: "Que quiere consultar el usuario, en pocas palabras." }, moduleKey: { type: "string" } }, required: ["query"] } } };
export const RUN_CAPABILITY_DEF = { type: "function", function: {
  name: "run_capability",
  description: "Ejecuta una consulta de solo lectura encontrada con find_capabilities. input respeta los parametros que ella indica.",
  parameters: { type: "object", properties: { capabilityId: { type: "string" }, input: { type: "object" } }, required: ["capabilityId"] } } };

// Keeps the largest array that fits the budget; the model is told how many rows exist and how many it received.
export function compactResult(value, maxChars = MAX_RESULT_CHARS) {
  if (JSON.stringify(value).length <= maxChars) return value;
  const out = Array.isArray(value) ? { filas: value } : { ...value };
  const key = Object.keys(out).filter(k => Array.isArray(out[k])).sort((a, b) => JSON.stringify(out[b]).length - JSON.stringify(out[a]).length)[0];
  if (!key) return { resumen: JSON.stringify(value).slice(0, maxChars), truncado: true };
  const total = out[key].length;
  while (out[key].length > 1 && JSON.stringify(out).length > maxChars) out[key] = out[key].slice(0, Math.ceil(out[key].length / 2));
  return { ...out, truncado: true, filasRecibidas: out[key].length, filasTotalesEnPagina: total, nota: "Resultado recortado: pide una pagina o un filtro mas especifico." };
}

// Field allowlists for reads whose service returns raw table rows. Privacy is decided here by field, never by truncation.
// The MCP tool keeps its public shape; only what reaches the model is projected. Financing, notes and ids of other tables stay out.
export const READ_PROJECTIONS = {
  fleet_vehicles_page: { rows: "data", fields: ["id", "plate", "brand", "model_name", "year", "color", "status", "economic_group_number", "economic_individual_number"] },
};
// Defense in depth for every read the model sees: credentials, internal auth identities, the company id and signed links never leave the server,
// whatever a service happens to return. Role/permission visibility stays with the services; this only drops what is never useful to the model.
const SENSITIVE_KEY = /pass(word|wd)|secret|token|credential|api[_-]?key|service[_-]?role|private[_-]?key|financ|auth[_-]?user[_-]?id|^company[_-]?id$/i;
const SIGNED_URL = /[?&](token|sig|signature|x-amz-signature|access_token)=/i;
// Free text can hold secrets someone pasted into a note: JWTs, provider keys, "password: x" pairs and Luhn-valid card numbers are masked (values, not just keys).
const LUHN = d => { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt && (n *= 2) > 9) n -= 9; s += n; alt = !alt; } return s % 10 === 0; };
const SECRET_TEXT = [/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, /\b(sk|gsk|pk|rk|xox[bp])[-_][\w-]{16,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\b(contrase(ñ|n)a|password|passwd|clave|pwd|token|secret)\s*[:=]\s*\S+/gi];
export function scrubText(s) {
  let out = s;
  for (const re of SECRET_TEXT) out = out.replace(re, "[dato sensible omitido]");
  return out.replace(/\b\d(?:[ -]?\d){12,18}\b/g, m => { const d = m.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && LUHN(d) ? "[dato sensible omitido]" : m; });
}
export function redact(value, stats = { removed: 0 }) {
  if (Array.isArray(value)) return value.map(v => redact(v, stats));
  if (typeof value === "string") { if (SIGNED_URL.test(value)) return (stats.removed++, "[enlace firmado omitido]"); const c = scrubText(value); if (c !== value) stats.removed++; return c; }
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) { if (SENSITIVE_KEY.test(k)) { stats.removed++; continue; } out[k] = redact(v, stats); }
  return out;
}
export function project(operation, value) {
  const p = READ_PROJECTIONS[operation];
  if (!p || !Array.isArray(value?.[p.rows])) return value;
  return { ...value, [p.rows]: value[p.rows].map(r => Object.fromEntries(p.fields.filter(f => f in r).map(f => [f, r[f]]))) };
}

// Which capabilities a MirAI turn may run: reads of allowed modules with a classified entity and an in-process executor.
// Reads the MI02-E privacy scan could not execute with real data (structured inputs, unavailable, or needing Purchases flow setup) stay out of the pilot
// until they are scanned; MIRAI_READ_DENY adds more at runtime. Everything else still passes `redact` and the owning service's authorization.
export const PILOT_READ_DENY = ["files_record_attachments", "inventory_ocr_search"];
const denied = (m, extra, base) => base.includes(m.operation ?? m.capabilityId?.split(":").pop()) || extra.has(m.capabilityId) || extra.has(m.capabilityId?.split(":").pop());
export const runnableFor = (allowed, env = process.env, base = PILOT_READ_DENY) => m => !denied(m, new Set(String(env.MIRAI_READ_DENY ?? "").split(",").map(s => s.trim()).filter(Boolean)), base) && m.operationKind === "read" && allowed.has(m.moduleKey) && (["declared", "multi"].includes(m.entityStatus) && ["service-read", "home-query"].includes(m.implementationReference?.runtime) || ["selection-bound", "service-read"].includes(m.implementationReference?.runtime) && selectionBoundAllowed(m.moduleKey, m.operation ?? m.capabilityId?.split(":").pop()));

export function createMiraiCapabilityRunner({ prisma, registry, env = process.env, modules = null, deny = PILOT_READ_DENY }) {
  let cached = null;
  const reg = () => (cached ??= typeof registry === "function" ? registry() : registry); // built on first use: nothing is loaded while the flag is off
  // `modules` (tests, scripts) pins a fixed set. Otherwise the set is the effective policy for the turn's company (pilot modules by
  // default, staged ones when granted, environment-named ones exactly as before; disabled lists applied): see mirai-enterprise-catalog.js.
  const allowedFor = (companyId) => (modules ? new Set(modules) : allowedReadModules(companyId, env));
  // Default OFF: real users only get these tools when an operator sets MIRAI_UNIVERSAL_READS=true.
  const enabled = () => env.MIRAI_UNIVERSAL_READS === "true";
  const runnableAt = (companyId) => runnableFor(allowedFor(companyId), env, deny);
  const context = ctx => buildDiscoveryContext({ prisma, authUserId: ctx.actorAuthUserId, companyId: ctx.companyId, surface: "mirai", cache: (ctx.capabilityCache ??= new Map()), policyAllows: runnableAt(ctx.companyId) });
  const paramsOf = schema => { const s = modelInputSchema(schema); return Object.keys(s.properties ?? {}).map(k => (s.required ?? []).includes(k) ? `${k}*` : k); };

  async function find(args, ctx) {
    await refreshPolicy();
    const dctx = await context(ctx);
    const out = reg().universal.search(dctx, { query: String(args?.query ?? "").slice(0, 240), moduleKey: args?.moduleKey, limit: CANDIDATES });
    const items = out.items.map(i => {
      const target = reg().universal.resolve(dctx, i.capabilityId);
      const row = { id: i.capabilityId, modulo: i.moduleKey, que_hace: i.description.slice(0, 120), entidad: i.entityKey ?? undefined };
      if (target?.runtime === "home-query") return { ...row, usar: `show_query_result con module=${i.moduleKey} entity=${i.entityKey}` };
      return { ...row, parametros: paramsOf(reg().universal.schema(dctx, i.capabilityId)?.inputSchema ?? {}) };
    });
    return items.length ? { candidatas: items, ambiguo: out.ambiguous || undefined } : { candidatas: [], nota: "Aqui no hay una consulta para eso. No inventes datos. Si el modulo esta en la lista de modulos disponibles y aun no lo activas, llama use_module con el y usa sus herramientas. Si tampoco sirve, explica la limitacion." };
  }

  async function run(args, ctx) {
    await refreshPolicy();
    const dctx = await context(ctx), id = String(args?.capabilityId ?? "");
    const target = reg().universal.resolve(dctx, id);
    if (!target) return { error: "Esa consulta no esta disponible para este usuario. Usa find_capabilities." };
    if (target.runtime === "home-query") return { error: `Usa show_query_result con module=${target.moduleKey} entity=${target.entityKey}.` };
    const adapter = reg().create(target.moduleKey, prisma), definition = adapter.queries?.find(q => q.name === target.operation);
    if (!definition || typeof definition.run !== "function") return { error: "Consulta no ejecutable." };
    try {
      const access = createMcpAccess(prisma, ctx.capabilityCache);
      const actx = await access.company(ctx.actorAuthUserId, ctx.companyId, definition.permission);
      await access.module(actx, target.moduleKey);
      if (definition.readPermission && !actx.can(definition.readPermission)) return { error: "No tienes permiso para esa consulta." };
      const domain = target.moduleKey.slice(6);
      const identity = miraiBinding(ctx) ?? { ownerId: ctx.actorAuthUserId, grantId: null, companyId: ctx.companyId };
      if (selectionBoundAllowed(target.moduleKey, target.operation) && !identity.grantId) return { error: "Esta consulta necesita una conversacion activa." };
      const exec = { ...actx, actorProfile: actx.profile, mcpIdentity: identity, mcpScopes: [...allowedFor(ctx.companyId)].map(m => `${m.slice(6)}:read`) };
      const input = (definition.inputSchema ?? parameterSchema(definition.definition?.parameters ?? definition.parameters)).parse(args?.input ?? {});
      if (adapter.guard) await adapter.guard(definition, input, exec);
      const result = await definition.run(input, exec);
      if (result?.error) return { error: String(result.error).slice(0, 300) };
      return compactResult(redact(project(target.operation, wire(result))));
    } catch (error) {
      if (error?.issues) return { error: "Parametros invalidos.", parametros: paramsOf(reg().universal.schema(dctx, id)?.inputSchema ?? {}), detalle: error.issues.slice(0, 3).map(i => `${i.path.join(".")}: ${i.message}`) };
      return { error: String(error?.message ?? "No se pudo consultar.").slice(0, 300) };
    }
  }

  return {
    enabled,
    defs: () => (enabled() ? [FIND_CAPABILITIES_DEF, RUN_CAPABILITY_DEF] : []),
    has: name => enabled() && (name === "find_capabilities" || name === "run_capability"),
    run: (name, args, ctx) => (name === "find_capabilities" ? find(args, ctx) : run(args, ctx)),
    hint: "Para consultas de solo lectura sobre inventarios, compras, vehiculos, proyectos/tareas, archivos y contactos: find_capabilities y luego run_capability (o show_query_result si asi lo indica). Para los demas modulos (por ejemplo ventas del punto de venta): use_module y sus herramientas. Sin candidata compatible en ninguno, explica la limitacion.",
  };
}
