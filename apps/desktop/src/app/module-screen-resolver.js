import { getCurrentModuleKey } from '@runly/core';
import { matchesFullscreenPath } from '../lib/runtime-modules-core.js';

export function hasBuiltInModule(screenMap, key) {
  const moduleKey = getCurrentModuleKey(key);
  return Object.keys(screenMap).some(entry => entry.startsWith(`${key}:`) || entry.startsWith(`${moduleKey}:`));
}

export function isPathAllowedByNavigation(module, subPath) {
  if(module?.key==='runly.website'&&(subPath==='/'||/^\/sites(?:\/|$)/.test(subPath))){
    const paths=module.manifest?.authorizedRoutes??module.authorizedRoutes??[];
    if(subPath==='/sites/new')return paths.includes('/sites/new');
    const matches=(list,target)=>list.some(path=>new RegExp('^'+path.replace(/:[^/]+/g,'[^/]+')+'$').test(target));
    return matches(paths,subPath);
  }
  // Reached from a site's Plantillas tab, so it is not a navigation entry of its own.
  if (module?.key === 'runly.website' && /^\/templates\/[^/]+\/(preview|detail)$/.test(subPath)) return true;
  // Sale receipt and Ticket Designer: reached from Cajas conectadas, not menu entries; the screens and the API check pos.admin.* / pos.receiptDesign.*.
  if (module?.key === 'runly.pos' && /^\/pos\/admin\/comprobante(?:\/disenos(?:\/[^/]+)?)?$/.test(subPath)) return true;
  // Where those screens and Cajas conectadas used to live (LegacyDevicesRedirect).
  if (module?.key === 'runly.identity' && /^\/identity\/(?:devices|receipt(?:-designs(?:\/[^/]+)?)?)$/.test(subPath)) return true;
  // Composed pages that are not menu entries are authorized per person by the API (routePermissions).
  const routes = module?.authorizedRoutes ?? module?.manifest?.authorizedRoutes ?? [];
  if (routes.some((path) => path !== '/' && new RegExp('^' + path.replace(/:[^/]+/g, '[^/]+') + '$').test(subPath))) return true;
  const navigation = module?.navigation ?? [];
  if (!navigation.length) return subPath === '/';
  if (subPath === '/') return true;
  // Declared full-screen routes (e.g. runly.lms '/learn/:courseId') are part of
  // the module even when no navigation entry covers them.
  if (matchesFullscreenPath(module, subPath)) return true;

  const modulePrefix = `/app/m/${module.key}`;

  function pathMatches(navPath) {
    if (!navPath) return false;
    // Normalize full paths to relative
    const pathname = navPath.split(/[?#]/)[0];
    const rel = pathname === modulePrefix || pathname.startsWith(`${modulePrefix}/`)
      ? (pathname.slice(modulePrefix.length) || '/')
      : pathname;
    // Root nav items authorize direct single-segment children (e.g. /:id detail pages).
    // Deeper paths (e.g. /categories/sub) are covered by their own nav entries.
    if (rel === '/') {
      const extra = subPath.slice(1); // strip leading /
      return extra.length > 0 && !extra.includes('/');
    }
    return subPath === rel || subPath.startsWith(`${rel}/`);
  }

  function itemAllows(item) {
    if (pathMatches(item?.path)) return true;
    return (item?.children ?? []).some(itemAllows);
  }

  return navigation.some(itemAllows);
}

export function resolveScreen(screenMap, requestedModuleKey, subPath, blueprintScreen) {
  const requested = screenMap[`${requestedModuleKey}:${subPath}`];
  if (requested) return requested;
  const moduleKey = getCurrentModuleKey(requestedModuleKey);
  const exact = screenMap[`${moduleKey}:${subPath}`];
  if (exact) return exact;
  if (
    moduleKey === "runly.identity" &&
    subPath.startsWith("/identity/receipt-designs/")
  ) {
    return screenMap["runly.identity:/identity/receipt-designs/:id"] ?? null;
  }
  if (
    moduleKey === "runly.identity" &&
    subPath.startsWith("/identity/roles/")
  ) {
    return screenMap["runly.identity:/identity/roles/:id"] ?? null;
  }
  if (
    moduleKey === "runly.identity" &&
    subPath.startsWith("/identity/users/")
  ) {
    if (subPath === "/identity/users/new") {
      return screenMap["runly.identity:/identity/users/new"] ?? null;
    }
    if (subPath.endsWith("/edit")) {
      return screenMap["runly.identity:/identity/users/:id/edit"] ?? null;
    }
    return screenMap["runly.identity:/identity/users/:id"] ?? null;
  }
  if (moduleKey === "runly.files" && subPath.startsWith("/files/")) {
    if (/^\/files\/[^/]+\/edit\/?$/.test(subPath)) return screenMap["runly.files:/files/:id/edit"];
    return screenMap["runly.files:/files/:id"] ?? null;
  }
  if (moduleKey === "runly.hr" && subPath.startsWith("/hr/employees/")) {
    return screenMap["runly.hr:/hr/employees/:id"] ?? null;
  }
  if (moduleKey === "runly.contacts" && subPath.startsWith("/contacts/")) {
    if (/^\/contacts\/new\/?$/.test(subPath)) return screenMap["runly.contacts:/contacts/new"] ?? null;
    if (/^\/contacts\/[^/]+\/edit\/?$/.test(subPath)) return screenMap["runly.contacts:/contacts/:id/edit"] ?? null;
    return screenMap["runly.contacts:/contacts/:id"] ?? null;
  }
  if (moduleKey === "runly.fleet") {
    if (subPath === "/" || subPath === "/summary") return screenMap["runly.fleet:/summary"] ?? null;
    if (subPath === "/logbook") return screenMap["runly.fleet:/logbook"] ?? null;
    if (subPath === "/vehicles" || subPath === "/vehicles/new") return screenMap["runly.fleet:/vehicles"] ?? null;
    if (subPath.startsWith("/vehicles/")) return screenMap["runly.fleet:/vehicles/:id"] ?? null;
    if (subPath === "/drivers" || subPath === "/drivers/new") return screenMap["runly.fleet:/drivers"] ?? null;
    if (subPath.startsWith("/drivers/")) return screenMap["runly.fleet:/drivers/:id"] ?? null;
    if (subPath === "/insurance" || subPath === "/insurance/new") return screenMap["runly.fleet:/insurance"] ?? null;
    if (subPath.startsWith("/insurance/")) return screenMap["runly.fleet:/insurance/:id"] ?? null;
    if (/^\/reports\/(maintenance|service|repair|other)\/new$/.test(subPath)) return screenMap["runly.fleet:/reports/:type/new"] ?? null;
    if (/^\/reports\/(maintenance|service|repair|other)\/[^/]+\/edit$/.test(subPath)) return screenMap["runly.fleet:/reports/:type/new"] ?? null;
    if (/^\/reports\/(maintenance|service|repair|other)$/.test(subPath) || subPath === "/reports") return screenMap["runly.fleet:/reports/:type"] ?? null;
    if (/^\/reports\/[^/]+$/.test(subPath)) return screenMap["runly.fleet:/reports/:id"] ?? null;
    if (/^\/catalogs\/(vehicle-types|vehicle-brands|vehicle-models)$/.test(subPath)) return screenMap["runly.fleet:/catalogs/:section"] ?? null;
    if (subPath === "/catalogs") return screenMap["runly.fleet:/catalogs/:section"] ?? null;
    return null;
  }
  if (moduleKey === "runly.ledger") {
    if (subPath === "/accounts" || subPath === "/accounts/new") return screenMap["runly.ledger:/accounts"] ?? null;
    if (subPath === "/accounts/import-ai") return screenMap["runly.ledger:/import-ai"] ?? null;
    if (subPath.endsWith("/import")) return screenMap["runly.ledger:/accounts/:id/import"] ?? null;
    if (subPath.startsWith("/accounts/") && !subPath.endsWith("/new")) return screenMap["runly.ledger:/accounts/:id"] ?? null;
    if (/^\/groups\/[^/]+$/.test(subPath)) return screenMap["runly.ledger:/groups/:id"] ?? null;
    if (subPath === "/groups") return screenMap["runly.ledger:/groups"] ?? null;
    if (subPath === "/memberships") return screenMap["runly.ledger:/memberships"] ?? null;
    if (subPath === "/categories" || subPath === "/categories/new") return screenMap["runly.ledger:/categories"] ?? null;
    if (subPath.startsWith("/categories/")) return screenMap["runly.ledger:/categories/:id"] ?? null;
    if (subPath === "/types" || subPath === "/types/new") return screenMap["runly.ledger:/types"] ?? null;
    if (subPath.startsWith("/types/")) return screenMap["runly.ledger:/types/:id"] ?? null;
    return null;
  }
  if (moduleKey === "runly.pfm") {
    if (subPath === "/" || subPath === "/overview") return screenMap["runly.pfm:/overview"] ?? null;
    if (subPath === "/wallets" || subPath === "/wallets/new") return screenMap["runly.pfm:/wallets"] ?? null;
    if (subPath.startsWith("/wallets/")) return screenMap["runly.pfm:/wallets/:id"] ?? null;
    if (subPath === "/recurring") return screenMap["runly.pfm:/recurring"] ?? null;
    if (subPath === "/receipts") return screenMap["runly.pfm:/receipts"] ?? null;
    if (subPath === "/categories") return screenMap["runly.pfm:/categories"] ?? null;
    if (subPath === "/budgets") return screenMap["runly.pfm:/budgets"] ?? null;
    return null;
  }
  if (moduleKey === "runly.website") {
    // Multisite workspace: every /sites/... route renders one router screen.
    if (subPath === "/" || subPath === "/sites" || subPath.startsWith("/sites/")) {
      return screenMap["runly.website:/sites"] ?? null;
    }
    // Pre-multisite entry points land on the company's default site.
    if (subPath === "/pages") return screenMap["runly.website:/legacy/pages"] ?? null;
    if (subPath === "/settings") return screenMap["runly.website:/legacy/settings"] ?? null;
    // Previous settings screen (SMTP, anti-spam, analytics), kept reachable until it is rebuilt per site.
    if (subPath === "/settings/legacy") return screenMap["runly.website:/settings/legacy"] ?? null;
    if (/^\/pages\/[^/]+\/editor$/.test(subPath)) {
      return screenMap["runly.website:/pages/:id/editor"] ?? null;
    }
    if (/^\/blog\/[^/]+\/editor$/.test(subPath)) {
      return screenMap["runly.website:/blog/:id/editor"] ?? null;
    }
    if (/^\/templates\/[^/]+\/detail$/.test(subPath)) {
      return screenMap["runly.website:/templates/:id/detail"] ?? null;
    }
    if (/^\/templates\/[^/]+\/preview$/.test(subPath)) {
      return screenMap["runly.website:/templates/:id/preview"] ?? null;
    }
    return screenMap[`runly.website:${subPath}`] ?? null;
  }
  if (moduleKey === "runly.documents") {
    if (subPath === "/templates") return screenMap["runly.documents:/templates"] ?? null;
    if (subPath === "/generated") return screenMap["runly.documents:/generated"] ?? null;
    return null;
  }
  if (moduleKey === "runly.growth") {
    if (subPath === "/") {
      return screenMap["runly.growth:/"] ?? null;
    }
    if (subPath === "/leads") {
      return screenMap["runly.growth:/leads"] ?? null;
    }
    if (/^\/leads\/[^/]+$/.test(subPath)) {
      return screenMap["runly.growth:/leads/:id"] ?? null;
    }
    return null;
  }
  if (moduleKey === "runly.catalog") {
    if (subPath === "/") return screenMap["runly.catalog:/"] ?? null;
    if (subPath.startsWith("/categories"))
      return screenMap["runly.catalog:/categories"] ?? null;
    if (subPath === "/inventory")
      return screenMap["runly.catalog:/inventory"] ?? null;
    // Any remaining subpath like /:id is the product detail screen
    return screenMap["runly.catalog:/:id"] ?? null;
  }
  if (moduleKey === "runly.pos") {
    if (subPath === "/" || subPath === "/pos/terminal") return screenMap["runly.pos:/pos/terminal"] ?? null;
    if (subPath === "/pos/tables") return screenMap["runly.pos:/pos/tables"] ?? null;
    if (subPath === "/pos/floor-planner") return screenMap["runly.pos:/pos/floor-planner"] ?? null;
    if (subPath === "/pos/stations") return screenMap["runly.pos:/pos/stations"] ?? null;
    if (subPath === "/pos/orders") return screenMap["runly.pos:/pos/orders"] ?? null;
    if (subPath === "/pos/sessions") return screenMap["runly.pos:/pos/sessions"] ?? null;
    if (subPath === "/pos/settings") return screenMap["runly.pos:/pos/settings"] ?? null;
    if (/^\/pos\/admin\/comprobante\/disenos\/[^/]+$/.test(subPath)) return screenMap["runly.pos:/pos/admin/comprobante/disenos/:id"] ?? null;
    if (/^\/pos\/comandero\/mesa\/[^/]+$/.test(subPath)) return screenMap["runly.pos:/pos/comandero/mesa/:tableId"] ?? null;
    return null;
  }
  if (moduleKey === "runly.inventory") {
    // The dashboard is the module landing page; /inventory is the item list.
    if (subPath === "/") return screenMap["runly.inventory:/inventory/summary"] ?? null;
    if (subPath === "/inventory") return screenMap["runly.inventory:/inventory"] ?? null;
    if (subPath === "/inventory/new") return screenMap["runly.inventory:/inventory/new"] ?? null;
    if (subPath === "/inventory/media") return screenMap["runly.inventory:/inventory/media"] ?? null;
    if (subPath === "/inventory/map") return screenMap["runly.inventory:/inventory/map"] ?? null;
    if (subPath === "/inventory/assignments") return screenMap["runly.inventory:/inventory/assignments"] ?? null;
    if (subPath === "/inventory/catalogs") return screenMap["runly.inventory:/inventory/catalogs"] ?? null;
    if (subPath === "/inventory/summary") return screenMap["runly.inventory:/inventory/summary"] ?? null;
    if (subPath === "/inventory/deregistrations") return screenMap["runly.inventory:/inventory/deregistrations"] ?? null;
    if (subPath === "/inventory/labels") return screenMap["runly.inventory:/inventory/labels"] ?? null;
    if (subPath === "/inventory/scan") return screenMap["runly.inventory:/inventory/scan"] ?? null;
    if (subPath === "/inventory/connections") return screenMap["runly.inventory:/inventory/connections"] ?? null;
    if (subPath === "/inventory/custodies") return screenMap["runly.inventory:/inventory/custodies"] ?? null;
    if (/^\/inventory\/custodies\/[^/]+$/.test(subPath)) return screenMap["runly.inventory:/inventory/custodies/:id"] ?? null;
    // Parameterized routes — must come after all static path checks
    if (/^\/inventory\/[^/]+\/edit$/.test(subPath)) return screenMap["runly.inventory:/inventory/new"] ?? null;
    if (/^\/inventory\/[^/]+$/.test(subPath)) return screenMap["runly.inventory:/inventory/:id"] ?? null;
    return null;
  }
  if (moduleKey === "runly.purchases") {
    const screen = (key) => screenMap[`runly.purchases:${key}`] ?? null;
    if (subPath === "/" || subPath === "/purchases") return screen("/purchases");
    if (subPath === "/purchases/approvals") return screen("/purchases/approvals");
    if (subPath === "/purchases/settings") return screen("/purchases/settings");
    if (subPath === "/purchases/suppliers") return screen("/purchases/suppliers");
    if (/^\/purchases\/suppliers\/[^/]+$/.test(subPath)) return screen("/purchases/suppliers/:id");
    if (/^\/purchases\/(orders|invoices|requests|receipts|cases|payments)$/.test(subPath)) return screen("/purchases/list");
    if (/^\/purchases\/(orders|invoices|requests)\/new$/.test(subPath)) return screen("/purchases/new");
    if (/^\/purchases\/(orders|invoices|requests)\/[^/]+\/edit$/.test(subPath)) return screen("/purchases/new");
    if (/^\/purchases\/(orders|invoices|requests|receipts|cases)\/[^/]+$/.test(subPath)) return screen("/purchases/:id");
    return null;
  }
  if (moduleKey === "runly.chat") {
    if (subPath === "/" || subPath === "/chat/inbox") return screenMap["runly.chat:/chat/inbox"] ?? null;
    if (/^\/chat\/attachment\/[^/]+\/edit\/?$/.test(subPath)) return screenMap["runly.chat:/chat/attachment/:id/edit"] ?? null;
    if (subPath.startsWith("/chat/inbox/")) return screenMap["runly.chat:/chat/inbox"] ?? null;
    if (subPath === "/chat/external") return screenMap["runly.chat:/chat/external"] ?? null;
    if (subPath === "/chat/templates") return screenMap["runly.chat:/chat/templates"] ?? null;
    return null;
  }
  if (moduleKey === "runly.attendance") {
    if (["/", "/people", "/punches", "/kiosks", "/requests", "/reports", "/setup"].includes(subPath)) return screenMap[`runly.attendance:${subPath}`] ?? null;
    return null;
  }
  if (moduleKey === "runly.canvas") {
    if (subPath === "/") return screenMap["runly.canvas:/"] ?? null;
    if (/^\/[^/]+\/?$/.test(subPath)) return screenMap["runly.canvas:/:boardId"] ?? null;
    return null;
  }
  if (moduleKey === "runly.bookings") {
    if (subPath === "/" || subPath === "/spaces") return screenMap["runly.bookings:/"] ?? null;
    if (["/agenda", "/reservations", "/resources", "/rooms"].includes(subPath)) return screenMap[`runly.bookings:${subPath}`] ?? null;
    // The space screen also hosts its full-page editors: /services/:id and /pages/:id ("new" to create).
    if (/^\/spaces\/[^/]+(\/(services|pages)\/[^/]+)?\/?$/.test(subPath)) return screenMap["runly.bookings:/spaces/:spaceId"] ?? null;
    return null;
  }
  if (moduleKey === "runly.ticketing") {
    if (subPath === "/" || subPath === "/events") return screenMap["runly.ticketing:/"] ?? null;
    // Event screen also hosts /events/new, /events/:id/edit and /events/:id/orders/:orderId.
    if (/^\/events\/[^/]+(\/(edit|orders\/[^/]+))?\/?$/.test(subPath)) return screenMap["runly.ticketing:/events/:eventId"] ?? null;
    if (/^\/checkin(\/[^/]+)?\/?$/.test(subPath)) return screenMap["runly.ticketing:/checkin"] ?? null;
    return null;
  }
  if (moduleKey === "runly.lms") {
    if (subPath === "/" || subPath === "/courses" || subPath === "/assessments" || subPath === "/review" || subPath === "/results" || subPath === "/certificates") return screenMap[`runly.lms:${subPath}`] ?? null;
    if (/^\/results\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/results/:assessmentId"] ?? null;
    if (/^\/results\/[^/]+\/sessions\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/results/:assessmentId/sessions/:sessionId"] ?? null;
    if (/^\/assessments\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/assessments/:assessmentId"] ?? null;
    if (/^\/assessments\/[^/]+\/activities\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/assessments/:assessmentId/activities/:activityId"] ?? null;
    if (/^\/evaluate\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/evaluate/:assessmentId"] ?? null;
    if (/^\/courses\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/courses/:courseId"] ?? null;
    if (/^\/courses\/[^/]+\/lessons\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/courses/:courseId/lessons/:lessonId"] ?? null;
    if (/^\/learn\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/learn/:courseId"] ?? null;
    if (/^\/course\/[^/]+\/?$/.test(subPath)) return screenMap["runly.lms:/course/:courseId"] ?? null;
    return null;
  }
  if (moduleKey === "runly.automations") {
    if (subPath === "/") return screenMap["runly.automations:/"] ?? null;
    if (/^\/[^/]+\/?$/.test(subPath)) return screenMap["runly.automations:/:key"] ?? null;
    return null;
  }
  if (moduleKey === "runly.core") {
    if (subPath === "/automations") return screenMap["runly.core:/automations"] ?? null;
    if (/^\/automations\/[^/]+$/.test(subPath)) return screenMap["runly.core:/automations/:key"] ?? null;
    if (subPath === "/module-builder") return screenMap["runly.core:/module-builder"] ?? null;
    if (subPath.startsWith("/module-builder/")) return screenMap["runly.core:/module-builder/:id"] ?? null;
    return null;
  }
  if (moduleKey === "runly.notes") {
    if (subPath === "/" || subPath === "/notes") return screenMap["runly.notes:/notes"] ?? null;
    if (subPath === "/notes/recent") return screenMap["runly.notes:/notes/recent"] ?? null;
    if (subPath === "/notes/shared") return screenMap["runly.notes:/notes/shared"] ?? null;
    if (subPath === "/notes/archive") return screenMap["runly.notes:/notes/archive"] ?? null;
    if (subPath === "/notes/trash")  return screenMap["runly.notes:/notes/trash"]  ?? null;
    return null;
  }
  if (subPath === "/") return screenMap[`${moduleKey}:/`] ?? null;
  if (!hasBuiltInModule(screenMap, moduleKey)) return blueprintScreen;
  return null;
}

