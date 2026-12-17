// Restricts the API surface when a request comes from a bound Runly POS host (spec 2026-12-17, F06a).
// The host never grants access: it only narrows what a request may reach and which company it may name.
// Identity of the host comes from the request authority (same-origin deployments, via the gateway's trusted
// authority) or, when the SPA lives on another origin than the API, from the browser's Origin header. A forged Origin
// can only add restrictions: every request still needs the user's own token and membership.
const API_PREFIXES = [
  "/pos/", "/catalog/", "/contacts", "/files/", "/auth/", "/user/me", "/profile/", "/memberships", "/companies",
  "/company/", "/runtime/", "/blueprints", "/instance/", "/health", "/realtime/", "/notifications", "/desktop/config",
  "/public/pos/", "/public/website/desktop/config", "/public/website/admin-origin-check", "/identity/devices",
];
// Static files and SPA routes the web server may serve on a POS host (checked by the nginx gate through the API).
const STATIC_EXACT = new Set(["/", "/app", "/app/", "/app/index.html", "/app/login", "/runtime-config.js", "/sw-notifications.js", "/pwa-bootstrap.js", "/site.webmanifest", "/favicon.ico"]);
const STATIC_PREFIXES = ["/app/assets/", "/app/p/pos/", "/runly/", "/module-logos/"];
const SHELL_MODULES = ["/app/m/runly.pos", "/app/m/runly.catalog"];
const STATIC_FILE = /^\/app\/[A-Za-z0-9._-]+\.(?:js|mjs|css|svg|png|jpe?g|webp|ico|woff2?|json|webmanifest)$/;

const pathOf = (value) => { try { return new URL(String(value ?? ""), "http://x").pathname; } catch { return ""; } };

export function posApiPathAllowed(path) {
  if (typeof path !== "string" || path.includes("..") || path.includes("//")) return false;
  return API_PREFIXES.some((prefix) => (prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix}/`)));
}

export function posShellStaticAllowed(originalUri) {
  if (typeof originalUri !== "string" || !originalUri.startsWith("/") || originalUri.includes("..") || originalUri.includes("\\")) return false;
  const path = pathOf(originalUri);
  if (!path || path.includes("..") || path.includes("//") || /%2e|%2f|%5c/i.test(path)) return false;
  if (STATIC_EXACT.has(path)) return true;
  if (STATIC_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (SHELL_MODULES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return true;
  return STATIC_FILE.test(path);
}

const notFound = (c) => c.json({ error: "Recurso no encontrado." }, 404);

export function createPosHostGuard({ domains, gateway }) {
  async function hostFor(c) {
    let authority = null;
    try { authority = await gateway.authority(c); } catch { /* an invalid authority is the website guard's concern */ }
    const direct = authority ? await domains.resolveHost(authority) : null;
    if (direct) return { posHost: direct, via: "host" };
    const origin = c.req.header("Origin");
    if (origin) {
      let originHost = null;
      try { originHost = new URL(origin).host; } catch { /* malformed Origin: ignored */ }
      const viaOrigin = originHost ? await domains.resolveHost(originHost) : null;
      if (viaOrigin) return { posHost: viaOrigin, via: "origin" };
    }
    return { posHost: null };
  }

  return async function posHostGuard(c, next) {
    const { posHost } = await hostFor(c);
    if (!posHost) return next();
    // Preflights carry no data; CORS answers them. Everything else must be on the POS allowlist.
    if (c.req.method === "OPTIONS") { c.set("posHost", posHost); return next(); }
    if (!posApiPathAllowed(c.req.path)) return notFound(c);
    if (posHost.companyId) {
      const asked = c.req.header("X-Runly-Company-Id");
      if (asked && asked !== posHost.companyId) return c.json({ error: "Este dominio pertenece a otra empresa.", code: "host_company_mismatch" }, 403);
      const slug = c.req.header("X-Runly-Company");
      if (slug && slug !== posHost.companySlug) return c.json({ error: "Este dominio pertenece a otra empresa.", code: "host_company_mismatch" }, 403);
    }
    c.set("posHost", posHost);
    return next();
  };
}
