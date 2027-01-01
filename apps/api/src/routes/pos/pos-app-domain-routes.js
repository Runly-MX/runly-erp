import { Hono } from "hono";
import { z } from "zod";
import { getCompanyId } from "./service-helpers.js";
import { posShellStaticAllowed } from "../../services/pos-host-guard.js";

const hostBody = z.object({ hostname: z.string().trim().min(3).max(253) }).strict();
const slugBody = z.object({ slug: z.string().trim().min(3).max(50) }).strict();

const fail = (c, error) => {
  if (error?.status && error?.code) return c.json({ error: error.message, code: error.code }, error.status);
  console.error("[runly.pos] app-domains", error);
  return c.json({ error: "No se pudo completar la operación." }, 500);
};
const run = (handler) => async (c) => { try { return await handler(c); } catch (error) { return fail(c, error); } };

// Administración > Dominios del punto de venta (pos.settings.manage). The company is always the caller's active one.
export function createPosAppDomainAdminRoutes({ domains, requirePermission }) {
  const app = new Hono();
  const admin = requirePermission("pos.settings.manage");
  const args = (c) => ({ companyId: getCompanyId(c), hostname: c.req.param("hostname") });
  app.get("/pos/app-domains", admin, run(async (c) => c.json({ data: await domains.list({ companyId: getCompanyId(c) }) })));
  app.post("/pos/app-domains/subdomain", admin, run(async (c) => {
    const parsed = slugBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Datos inválidos.", code: "validation_failed" }, 400);
    return c.json({ data: await domains.claimSubdomain({ companyId: getCompanyId(c), slug: parsed.data.slug }) }, 201);
  }));
  app.post("/pos/app-domains", admin, run(async (c) => {
    const parsed = hostBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Datos inválidos.", code: "validation_failed" }, 400);
    return c.json({ data: await domains.addCustom({ companyId: getCompanyId(c), hostname: parsed.data.hostname }) }, 201);
  }));
  app.get("/pos/app-domains/:hostname", admin, run(async (c) => c.json({ data: await domains.status(args(c)) })));
  app.post("/pos/app-domains/:hostname/verify", admin, run(async (c) => c.json({ data: await domains.verify(args(c)) })));
  app.post("/pos/app-domains/:hostname/check-https", admin, run(async (c) => c.json({ data: await domains.checkHttps(args(c)) })));
  app.post("/pos/app-domains/:hostname/release", admin, run(async (c) => c.json({ data: await domains.release(args(c)) })));
  return app;
}

// Public: which POS host is this? The answer comes only from the host the guard resolved (never from a parameter).
// Any other host (unknown, pending, released, ambiguous, disabled company) answers the same `data: null`: every ERP page asks
// this on load, so "not a POS host" is a normal answer and not an error in the browser console.
export function createPosHostPublicRoutes({ prisma }) {
  const app = new Hono();
  app.get("/public/pos/host", run(async (c) => {
    const host = c.get("posHost");
    c.header("Cache-Control", "no-store");
    if (!host) return c.json({ data: null });
    if (!host.companyId) return c.json({ data: { kind: host.kind, hostname: host.hostname, company: null } });
    const company = await prisma.company.findFirst({ where: { id: host.companyId, enabled: true }, select: { id: true, name: true, slug: true } });
    if (!company) return c.json({ data: null });
    return c.json({ data: { kind: host.kind, hostname: host.hostname, company } });
  }));
  return app;
}

// nginx auth_request helper for POS hosts: 204 only for a bound POS host asking for a shell file. Never the ERP.
export function posShellGateDecision({ posHost, originalUri }) {
  return Boolean(posHost) && posShellStaticAllowed(originalUri);
}
