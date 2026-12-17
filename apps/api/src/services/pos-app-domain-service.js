import { randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

import { WebsiteServiceError } from "../routes/website/service-helpers.js";
import { strictWebsiteHostname } from "./website-gateway-service.js";
import { normalizeCustomHostname } from "./website-custom-domain-service.js";
import { createGrowthMonitorProbes, describeNetworkError, evaluateSslCheck, registrableDomain } from "./growth-monitor-probes.js";

// Hostnames of the independent Runly POS shell (spec 2026-12-17-pos-independent-apps-design.md, F06a).
// A host never authorizes anyone nor picks a company for a user: it only (a) is known or not, (b) optionally narrows
// requests to one company and (c) selects the restricted POS surface. Anything unknown, pending, released or present
// in website_domain as well (ambiguous) resolves to null and is answered like any other unknown host.
const fail = (status, code, message) => new WebsiteServiceError(message, status, code);
const TXT_PREFIX = "_runly-verify.";
const RESERVED_SLUGS = new Set(["admin", "api", "app", "auth", "login", "www", "mail", "erp", "mcp", "runly", "atlas", "internal", "system", "pos", "status"]);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
const VERIFY_THROTTLE_MS = 10_000;
const HTTPS_THROTTLE_MS = 60_000;
const RESOLVE_TTL_MS = 15_000;
const MESSAGES = {
  reserved: "Ese dominio no se puede usar para el punto de venta.",
  taken: "Ese dominio ya está conectado a otro sitio o caja.",
  limit: "Se alcanzó el máximo de dominios del punto de venta de esta empresa.",
  unavailable: "Esta instalación no tiene dominios propios habilitados para el punto de venta.",
  noNamespace: "Esta instalación no tiene un dominio configurado para subdominios del punto de venta.",
  slug: "Usa de 3 a 50 letras minúsculas, números o guiones.",
  txtMissing: "Todavía no encontramos el registro TXT. Los cambios de DNS pueden tardar unos minutos; inténtalo de nuevo.",
};

const defaultResolveAddresses = async (host) => {
  const settle = async (promise) => { try { return await promise; } catch { return []; } };
  const [v4, v6, cnames] = await Promise.all([settle(dns.resolve4(host)), settle(dns.resolve6(host)), settle(dns.resolveCname(host))]);
  return { addresses: [...v4, ...v6], cnames: cnames.map((name) => name.toLowerCase().replace(/\.$/, "")) };
};
const defaultProbeHttps = async (host) => {
  const raw = await createGrowthMonitorProbes().probeSsl({ host, port: 443 });
  if (raw.error) return "unreachable";
  return evaluateSslCheck(raw, {}).ok ? "ok" : "invalid";
};

export function createPosAppDomainService({
  prisma,
  officialHost = process.env.RUNLY_POS_OFFICIAL_HOST || null,
  namespaceRoot = process.env.RUNLY_POS_NAMESPACE_ROOT || null,
  adminHosts = [],
  target = process.env.RUNLY_POS_CUSTOM_DOMAIN_TARGET || process.env.RUNLY_WEBSITE_CUSTOM_DOMAIN_TARGET || null,
  limit = Number(process.env.RUNLY_POS_CUSTOM_DOMAIN_LIMIT) || 10,
  resolveTxt = (name) => dns.resolveTxt(name),
  resolveAddresses = defaultResolveAddresses,
  probeHttps = defaultProbeHttps,
  now = () => new Date(),
} = {}) {
  const official = officialHost ? strictWebsiteHostname(officialHost) : null;
  const admin = new Set(adminHosts.filter(Boolean).map((host) => String(host).split(":")[0].toLowerCase()));
  const adminRegistrable = new Set([...admin].map((host) => registrableDomain(host)).filter(Boolean));
  const lastRun = new Map();
  const cache = new Map();

  function throttle(key, ms) {
    const at = now().getTime();
    if (lastRun.size > 2000) for (const [k, t] of lastRun) if (at - t > 5 * 60_000) lastRun.delete(k);
    if (at - (lastRun.get(key) ?? 0) < ms) throw fail(429, "rate_limited", "Espera unos segundos antes de volver a intentarlo.");
    lastRun.set(key, at);
  }

  // Hot path (every request on a POS host): a short cache. A released or revoked domain stops within RESOLVE_TTL_MS.
  async function resolveHost(rawHost) {
    let host;
    try { host = strictWebsiteHostname(String(rawHost ?? "")); } catch { return null; }
    if (admin.has(host)) return null;
    if (official && host === official) return { kind: "official", hostname: host, companyId: null };
    const at = now().getTime();
    const hit = cache.get(host);
    if (hit && hit.until > at) return hit.value;
    const row = await prisma.posAppDomain.findUnique({ where: { hostname: host } });
    let value = null;
    if (row && row.state === "assigned" && row.ready) {
      // Defensive: the DB triggers keep the two tables disjoint, but an ambiguous host must never resolve.
      const [clash, company] = await Promise.all([
        prisma.websiteDomain.findUnique({ where: { hostname: host }, select: { hostname: true } }),
        prisma.company.findFirst({ where: { id: row.companyId, enabled: true }, select: { slug: true } }),
      ]);
      if (!clash && company) value = { kind: row.kind, hostname: host, companyId: row.companyId, companySlug: company.slug };
    }
    if (cache.size > 2000) cache.clear();
    cache.set(host, { value, until: at + RESOLVE_TTL_MS });
    return value;
  }
  const forget = (hostname) => cache.delete(hostname);

  function assertClaimable(hostname) {
    const underPlatform = namespaceRoot && (hostname === namespaceRoot || hostname.endsWith(`.${namespaceRoot}`));
    const isAdmin = admin.has(hostname) || adminRegistrable.has(registrableDomain(hostname));
    if (underPlatform || isAdmin || hostname === official || RESERVED_SLUGS.has(hostname.split(".")[0])) throw fail(409, "hostname_reserved", MESSAGES.reserved);
  }

  function view(row, extra = {}) {
    const records = [];
    if (row.kind === "custom" && row.state === "pending" && row.verificationToken) records.push({ type: "TXT", name: `${TXT_PREFIX}${row.hostname}`, value: row.verificationToken });
    if (row.kind === "custom" && row.state !== "released" && target) {
      const apex = registrableDomain(row.hostname) === row.hostname;
      records.push(net.isIP(target) ? { type: net.isIPv6(target) ? "AAAA" : "A", name: row.hostname, value: target } : { type: apex ? "ALIAS" : "CNAME", name: row.hostname, value: target });
    }
    return {
      hostname: row.hostname, kind: row.kind, state: row.state, ready: row.ready, verifiedAt: row.verifiedAt ?? null,
      httpsState: row.httpsState ?? "unknown", httpsCheckedAt: row.httpsCheckedAt ?? null, lastError: row.lastError ?? null, dnsRecords: records, ...extra,
    };
  }
  const owned = async (a) => {
    const row = await prisma.posAppDomain.findFirst({ where: { hostname: normalizeCustomHostname(a.hostname), companyId: a.companyId } });
    if (!row) throw fail(404, "not_found", "Recurso no encontrado.");
    return row;
  };

  async function list({ companyId }) {
    const rows = await prisma.posAppDomain.findMany({ where: { companyId }, orderBy: { createdAt: "asc" } });
    return { officialHost: official, namespaceRoot, customAvailable: Boolean(target), limit, items: rows.map((row) => view(row)) };
  }

  async function claimSubdomain({ companyId, slug }) {
    if (!namespaceRoot) throw fail(409, "namespace_unavailable", MESSAGES.noNamespace);
    const value = String(slug ?? "").toLowerCase();
    if (!SLUG.test(value) || RESERVED_SLUGS.has(value) || /^(?:runly|atlas|internal|system|admin|api|auth)-/.test(value) || value.includes("--")) throw fail(422, "slug_invalid", MESSAGES.slug);
    const hostname = strictWebsiteHostname(`${value}.${namespaceRoot}`);
    const existing = await prisma.posAppDomain.findUnique({ where: { hostname } });
    if (existing) {
      if (existing.companyId === companyId && existing.kind === "platform") {
        if (existing.state === "released") { forget(hostname); return view(await prisma.posAppDomain.update({ where: { hostname }, data: { state: "assigned", ready: true } })); }
        return view(existing);
      }
      throw fail(409, "hostname_taken", MESSAGES.taken);
    }
    try {
      return view(await prisma.posAppDomain.create({ data: { hostname, companyId, kind: "platform", state: "assigned", ready: true } }));
    } catch (error) {
      if (error.code === "P2002" || error.code === "23505" || /belongs to a website/.test(error.message ?? "")) throw fail(409, "hostname_taken", MESSAGES.taken);
      throw error;
    }
  }

  async function addCustom({ companyId, hostname: input }) {
    if (!target) throw fail(409, "custom_domains_unavailable", MESSAGES.unavailable);
    const hostname = normalizeCustomHostname(input);
    assertClaimable(hostname);
    const token = randomBytes(32).toString("base64url");
    const existing = await prisma.posAppDomain.findUnique({ where: { hostname } });
    if (existing) {
      const mine = existing.companyId === companyId && existing.kind === "custom";
      if (mine && existing.state !== "released") return view(existing);
      // A released name is claimed again; ownership is proven by DNS, never by history.
      if (existing.state === "assigned" || (existing.state === "pending" && !mine)) throw fail(409, "hostname_taken", MESSAGES.taken);
      if (existing.kind !== "custom") throw fail(409, "hostname_taken", MESSAGES.taken);
      const claimed = await prisma.posAppDomain.updateMany({ where: { hostname, state: existing.state }, data: { companyId, state: "pending", ready: false, verificationToken: token, verifiedAt: null, httpsState: null, httpsCheckedAt: null, lastError: null, dnsTarget: target } });
      if (!claimed.count) throw fail(409, "hostname_taken", MESSAGES.taken);
      forget(hostname);
      return view(await prisma.posAppDomain.findUnique({ where: { hostname } }));
    }
    const used = await prisma.posAppDomain.count({ where: { companyId, kind: "custom", state: { not: "released" } } });
    if (used >= limit) throw fail(409, "limit_reached", MESSAGES.limit);
    try {
      return view(await prisma.posAppDomain.create({ data: { hostname, companyId, kind: "custom", state: "pending", ready: false, verificationToken: token, dnsTarget: target } }));
    } catch (error) {
      if (error.code === "P2002" || error.code === "23505" || /belongs to a website/.test(error.message ?? "")) throw fail(409, "hostname_taken", MESSAGES.taken);
      throw error;
    }
  }

  async function verify(a) {
    const row = await owned(a);
    if (row.kind !== "custom") return view(row);
    if (row.state === "released") throw fail(409, "hostname_released", "Ese dominio ya fue liberado. Agrégalo de nuevo para conectarlo.");
    if (row.state === "assigned") return view(row);
    throttle(`verify:${row.hostname}`, VERIFY_THROTTLE_MS);
    let found = false;
    let error = null;
    try {
      const records = await resolveTxt(`${TXT_PREFIX}${row.hostname}`);
      found = records.some((chunks) => (Array.isArray(chunks) ? chunks.join("") : String(chunks)).trim() === row.verificationToken);
    } catch (err) {
      error = ["ENODATA", "ENOTFOUND"].includes(err?.code) ? null : describeNetworkError(err);
    }
    if (!found) return view(await prisma.posAppDomain.update({ where: { hostname: row.hostname }, data: { lastError: error ?? MESSAGES.txtMissing } }));
    forget(row.hostname);
    return view(await prisma.posAppDomain.update({ where: { hostname: row.hostname }, data: { state: "assigned", ready: true, verifiedAt: now(), verificationToken: null, lastError: null } }));
  }

  async function status(a) {
    const row = await owned(a);
    let pointsHere;
    if (target && row.kind === "custom" && row.state !== "released") {
      try {
        const { addresses, cnames } = await resolveAddresses(row.hostname);
        const targetAddresses = net.isIP(target) ? [] : (await resolveAddresses(target)).addresses;
        if (net.isIP(target)) pointsHere = addresses.includes(target);
        else pointsHere = cnames.includes(target.toLowerCase()) || addresses.some((address) => targetAddresses.includes(address));
      } catch { pointsHere = false; }
    }
    return view(row, pointsHere === undefined ? {} : { pointsHere });
  }

  async function checkHttps(a) {
    const row = await owned(a);
    if (row.state !== "assigned") throw fail(409, "not_verified", "Verifica primero la propiedad del dominio.");
    throttle(`https:${row.hostname}`, HTTPS_THROTTLE_MS);
    return view(await prisma.posAppDomain.update({ where: { hostname: row.hostname }, data: { httpsState: await probeHttps(row.hostname), httpsCheckedAt: now() } }));
  }

  // The row is kept (append-only history) but stops serving within the resolve cache window.
  async function release(a) {
    const row = await owned(a);
    forget(row.hostname);
    if (row.state === "released") return view(row);
    return view(await prisma.posAppDomain.update({ where: { hostname: row.hostname }, data: { state: "released", ready: false, verificationToken: null, httpsState: null, lastError: null } }));
  }

  return { resolveHost, list, claimSubdomain, addCustom, verify, status, checkHttps, release, officialHost: official };
}
