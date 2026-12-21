# Runly Website Experience: WX1, WX2 and WX3

Status: candidate, local, not pushed, not published, not deployed.
Scope: `runly.website` admin experience (navigation, layout, capabilities, dashboard). Atlas Builder, the public renderer, Aurum and the template catalogue were not changed.

## 1. Initial audit

Method: read of `apps/desktop/src/modules/runly.website`, the Website admin contract service, Growth analytics routes and the shell sidebar; real captures of every view (light/dark, 1440 and 390 px) in an isolated lab (Docker Supabase + API + web build of the working tree). Evidence: `shots/before/`.

| Class | Finding | Where |
|---|---|---|
| Visual | Decorative gradient hero repeated in the overview, gradient section headers, tinted icon tiles on every panel, orange success banners in the publish sheet, gradient art tiles in "new site" | `SiteSectionHeader`, `SitePanel`, `SiteOverview`, `PublishSheet`, `NewSiteScreen` |
| Visual | Hard-coded orange accents in about 50 places inside the module (brand orange of the shell, not a Website identity) | whole module |
| UX | Context bar showed a full sentence when an action was disabled, widening the header to three lines and shifting the layout | `CapabilityButton`, `SiteContextBar` |
| UX | "Publicar" and "Vista previa" shown twice (context bar and hero); the status shown twice | `SiteOverview` |
| UX | Flat sidebar of 13 items with no grouping | `siteSections.js` |
| Functional | "En uso" in Tema meant only "chosen in the draft", not what visitors see | `WebsiteThemeScreen`, `ThemePicker` |
| Functional | Setup checklist had steps hard-coded as never done (catalog, form, preview) and a fake percentage; dismiss state kept in `localStorage` | `SiteOverview`, `SetupChecklist` |
| Functional | "Cambiar plantilla" went to the legacy `/templates` route outside the site | `WebsiteThemeScreen` |
| Functional | An active ZIP publication still offered Pages, Blog, Tema and Forms as if they were live | `siteSections.js` filtered only by site type |
| Functional | The "Vista previa" of the theme was a mock-up that read as the real site | `ThemePreviewCard` |
| Integration | Dashboard had no traffic at all although Growth already mirrors each WebsiteSite as a property | n/a |
| Accessibility | Disabled-action reasons were only in `title`/`sr-only`, not reachable by touch | `CapabilityButton` |
| Architecture | Section availability decided in three places (sidebar filter, workspace alert, per-screen) | `sectionForMode`, `SiteWorkspace` |

Contracts audited before changing behaviour: `GET /website/sites/:id/state` (capabilities, `sectionCapabilities`, `changes`, `hasUnpublishedChanges`), `website-release-service` (release `kind`, theme in the manifest), `growth-analytics-service` (`siteId` is the Growth property id, `websiteSiteId` links it to the site).

## 2. What was built

### WX1: identity, navigation, layouts
- **Context bar** (`SiteContextBar`): one compact row with the site switcher (name wraps to two lines, never truncated to nothing), status chip, and the four contextual actions: public visit (only when a ready address exists), preview, editor (opens the homepage draft), publish. The breadcrumb duplicate was removed (the shell already shows module, site, section). Disabled actions open a popover with the reason (click, tap or keyboard) and no longer change the bar height.
- **Navigation** (`siteSections.js`, shell `item.section`): Vista general / Contenido (Páginas, Blog, Diseño) / Negocio (Formularios, Catálogo, Pedidos, Pagos, Solicitudes, Tienda y servicios) / Administración (Publicaciones, Dominios, Importar ZIP, Correo y analítica, Configuración). Section ids and deep links are unchanged; only labels moved (Resumen to Vista general, Apariencia to Diseño). Legacy redirects were not touched.
- **Look**: neutral surfaces, one hairline card, plain titles, blue accent scoped by `website-accent.css` (same body-class pattern as the Builder workspace so portaled dialogs and popovers match; light and dark). The sidebar takes the accent through `module.color`. No gradients, no icon tiles.
- **Layout archetypes**: dashboard (`SiteOverview`), list (`SitesListScreen`, `SitePages`), settings (`SiteSettings`, `WebsiteSettingsScreen`), edit with preview (`SiteEditorScreen`, Tema with sample), guided flows (`NewSiteScreen`, wizard, `PublishSheet`, `SiteImport`). They share `SiteSectionHeader` and `SitePanel`, which were flattened in place so every view changed at once.

### WX2: functional coherence
Four axes kept apart in `lib/siteModel.js` (pure, tested):

| Axis | Source of truth | Values |
|---|---|---|
| Site type | `draftIdentity.siteType` | website, ecommerce, blog, landing |
| Draft source | always Atlas | pages, blog, theme, menus |
| Publication kind | `state.publicationKind` (new, from the active manifest) | builder, dist (ZIP), legacy, none |
| Template origin | starting point only | never a second source |

`resolveSections()` returns one status per section: available, readOnly, notApplicable, needsConfig, needsIntegration, blocked, unavailable, historical. Server reason codes map to statuses in one table (`resolveCapability`). The server stays the authority: the model only explains and orders; every command is still authorised in the API.

Capability matrix (what the model resolves today):

| Section | Informativo / blog / landing (Atlas) | Tienda | ZIP active | No permission | Archived |
|---|---|---|---|---|---|
| Vista general, Publicaciones, Dominios, Configuración, Correo y analítica | available | available | available | blocked (hidden) | read only |
| Páginas, Blog, Diseño, Formularios | available | available | historical (grouped as "Borrador Atlas · sin publicar", banner explains it does not reach the site) | blocked | read only |
| Catálogo, Pagos | not applicable (hidden, deep link explains) | available | available | blocked | read only |
| Pedidos | historical (data kept) | available | available | blocked | historical |
| Importar ZIP | available / needs configuration if isolated origins are missing | same | same | blocked | read only |
| Preview, public visit | needs configuration when the installation has no isolated preview domain | same | same | blocked | disabled |

Themes, templates and styles:
- **Theme library** (`/website/themes`): tokens and typography saved per site. Saving a theme edits the library entry only.
- **Choosing** a theme writes `themeId` into the revisioned draft identity (`Elegir para el borrador`). Nothing public changes.
- **Publishing** copies the chosen theme's tokens into the release manifest. `state.changes` carries a `theme` entry while the saved tokens differ from the published ones.
- Stages shown: saved, "En el borrador · se publica al publicar", Publicado (only when chosen, a release exists and no theme change is pending; with identical tokens the server reports no change and the UI says Publicado, truthfully). "En uso" no longer appears.
- A **template** is applied once: it copies pages (and optionally the theme) into the draft. It is "Solo punto de partida" in the model panel.
- The theme sample is labelled "Muestra del tema" with example content; "Ver el borrador del sitio" opens the real isolated preview in its own tab (the preview origin is private and one-time by design, so it cannot be embedded).
- Element-level overrides and per-page styles live in Atlas documents and are untouched.

SMTP: stored per company (`/settings/website-smtp`). The card says "Toda la empresa" and warns that changing it affects every site; analytics, Turnstile and customer accounts say "Solo este sitio".

### WX3: dashboard and Growth
- Site to Growth mapping: Growth mirrors each WebsiteSite as a property of kind `website_module` with `websiteSiteId`. `GET /growth/analytics/sites` now returns `websiteSiteId` (one field). The dashboard finds its property by it and calls the existing `overview`, `acquisition`, `content` and `conversions` reports with that `siteId`. No storage, processing or query of analytics was added.
- Published site: KPIs with previous-period delta, daily sessions and views chart, top pages, acquisition sources, form submissions, 7/30/90 day filter, link to the advanced Growth reports, publication summary (source, current version, revisions, address) and recent content.
- Draft site: readiness panel with real signals only (public pages, the server's own preflight verdict, address, forms, catalog, analytics mode), progress counted over required steps, recent pages that open their editor, no fake percentage and no `localStorage` dismissal.
- Explicit states: no permission (`growth.analytics.read`), loading, Growth unavailable, site not measured yet, measurement off (with a link to Correo y analítica), no data in the period.
- Not invented: commercial metrics beyond form submissions (orders and revenue have no Growth report); Pedidos is one click away.

## 3. Inventory

New: `lib/siteModel.js`, `components/SiteModelPanel.jsx`, `components/dashboard/SiteTraffic.jsx`, `components/dashboard/SiteReadiness.jsx`, `hooks/useSiteDashboard.js`, `screens/sites/website-accent.css`, `lib/__tests__/site-model.test.js`.
Reused from `@runly/ui` (no change to the package): `Popover`, `SegmentedControl`, `StatusPill`, `ProgressBar`, `EmptyState`, `ErrorState`, `Skeleton`, `Alert`, `DropdownMenu`, `ChipTabs`. Reused from Growth: `buildAnalyticsQuery`, `resolveAnalyticsFilters`, number formatters, the SDK `runly.growth.*` methods. Reused from the shell: sidebar `item.section` blocks and `module.color`.
API: `publicationKind` in the site state; `websiteSiteId` in `listSites` (test updated).

## 4. Verification

See section 6 of the brief and `results/` in the review package: functional journeys against the real API and a disposable database (`.e2e/wx-flows.mjs`), browser checks with assertions (`.e2e/wx-ui.mjs`), 239 unit and contract tests in the touched areas, ESLint on the module, and a WCAG AA contrast scan plus a keyboard focus check over 10 views in both themes (0 contrast failures, 0 stops without a focus indicator; two destructive buttons were fixed locally because the shared `Button` destructive variant is 3.8:1 in light mode, see limitations). Screens captured in light and dark at 1440 and 390 px, and responsive sweeps at 320, 390, 768, 1024, 1440 and 1920 px with the sidebar expanded and collapsed.

## 5. Limitations and pending

- **ZIP publication in the browser was verified with a mocked `state` response.** Activating a ZIP release requires the installation's isolated HTTPS origins; the lab does not have them and the API correctly answers `isolation_required`. Import, validation and release preparation were verified against the real API. This is an infrastructure authorisation item, not a code defect.
- Public site rendering was verified through the release manifest (routes and theme tokens), not through a public host, for the same reason. The preview "Vista previa" stays disabled in the lab with the explanation popover (`needsConfig`).
- An archived site returns 404 on direct reads (existing server behaviour), so its read-only status is unreachable in the UI today; the model supports it for when that changes.
- The editor's inner chrome (Atlas Web Builder) is out of scope and unchanged.
- Store dashboard sales come from the site's own paid orders through `GET /sites/:siteId/orders-summary` (permission `website.orders.read`), not from Growth. Refunds are counted on the orders paid in the window, not by refund date. Reservations (Bookings) have no per-site aggregate, so they are not shown.
- Shared `Button` destructive variant fixed in `@runly/ui`: `bg-red-600 hover:bg-red-700` (4.83:1). Other consumers keep the same shape and only get a slightly darker red.
- `.e2e/wx-ui.mjs`, `wx-shots.mjs`, `wx2-ui.mjs` use the new labels; older `.e2e/website-*` drivers (not run) may still use `Resumen`/`Apariencia`.
- Touch-device QA of the popover reasons and the segmented range control is pending on a real phone.

## 6. Corrections after the owner review (APTO CON CORRECCIONES)

- **Mobile tables**: every `DataTable` of the module renders record cards below 768 px (Pedidos, Solicitudes, cupones, entregas, catalogo, cuentas, paginas). Clipping is measured per element, not only page overflow (`.e2e/wx2-ui.mjs`).
- **Tabs, wizard, header**: Diseno tabs on their own row; wizard shows the full label of the current step; the context bar is compact on phones (name clamped, full name in the site menu); the workspace keeps bottom padding so the floating chat button does not cover content.
- **Duplicated actions**: one Publicar (context bar); Blog and Formularios show their header action only when the list has items.
- **Layouts**: Dominios (address list + connection panel, two columns), Importar ZIP (5 guided steps + history), Configuracion split into Correo / Medicion / Proteccion / Cuentas de clientes, Tienda y servicios in tabs, theme picker as one selector.
- **Source coherence**: "En el sitio publico" was a real model defect (it ignored the active source). With a ZIP active the column says "No visible - sitio ZIP" and Atlas pages show "Solo borrador Atlas". The publish sheet states the source and, when it replaces a ZIP, requires an explicit confirmation. Versions and history are untouched.
- **Theme contract**: one resolver (`apps/desktop/src/website/siteTheme.js`) is used by the public renderer, preview and editors: per-group merge, flat legacy themes, base font size, heading weight (applies only where a block does not set its own), reset to the Atlas defaults. Verified on real template pages (atlas-aurora, atlas-maya, atlas-negocio) rendered in Chromium: 17/17 (`scripts/test-website-theme-render.mjs`).
- **Real preview**: embedded preview of the page would need the isolated origin; it was NOT relaxed. Diseno shows a checklist (saved + chosen) and opens the draft in a secure tab.
- **Dashboard**: legend and units, KPI definitions, compact KPIs, store sales from orders, a warning when a release is active but no address is ready.
- **Mis sitios**: no stored site screenshots exist, so the fake browser thumbnail was removed instead of inventing one.
- **Still not certified**: real ZIP activation and public rendering through a public host need the isolated HTTPS origins (single blocker, infrastructure). Touch-device QA is pending.
