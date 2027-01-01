# RME3 Runtime Capabilities (Installer Mode)

This document defines what custom modules can use when Runly ERP is installed from Docker images (without full source build).

## Runly package migration

New modules use `@runly/*`. Existing `@atlas/*` imports remain supported and share the same implementation.
`defineRunlyModule`, `createRunlyClient`, and `RunlyTable`/`RunlyForm` are aliases of the existing factories/renderers.
Use these new imports after deploying the matching Runly API and web images; earlier web images do not resolve the new scope.
Module keys such as `atlas.core` remain unchanged. Use `RUNLY_MODULES_DIR`,
`RUNLY_PROJECT_ROOT`, `RUNLY_API_URL`, and `VITE_RUNLY_API_URL` in new configuration;
the corresponding Atlas variable remains a fallback when the Runly key is absent.
The web runtime exposes `window.__RUNLY_RUNTIME_CONFIG__` and its legacy alias to
the same public object. Storefront `window.ATLAS_CONFIG` and native host globals
keep their existing contracts.

## Scope

### Android: funciones del dispositivo

Runly Android 1.2.0 expone `window.__RUNLY_DEVICE__` con `status()`,
`requestPermission(name)`, `openSettings(name)`, `pairedBluetoothDevices()`,
`readNfcTag()` y `stopNfcReader()`; los hosts con la capacidad `bluetooth-print`
agregan `printBluetoothRaw(address, base64)` (SDK: `device.bluetooth.print`, ver
`docs/mobile/RUNLY_NATIVE_HOST.md`). Los permisos solicitables son `camera`,
`microphone`, `notifications` y `bluetooth`. Consultar disponibilidad primero
y solicitar permisos desde una acción del usuario. NFC devuelve identificador
y tecnologías; no ofrece pagos/escritura. Bluetooth consulta emparejados, sin
escaneo BLE ni conexión genérica. Cámara/audio conservan `getUserMedia`.

En imágenes web con el SDK actualizado también está disponible
`createRunlyDeviceClient` desde `@runly/sdk`. El bridge inyectado por el APK
funciona con imágenes web anteriores. Guía: `docs/mobile/RUNLY_NATIVE_HOST.md`.

Installer mode means:
- API and worker run from published images.
- Web runs from a prebuilt Vite bundle image.
- Operators edit modules in a host `custom-modules/` folder that is mounted into the container at `ATLAS_MODULES_DIR` (for example `/app/modules/custom`).
- If `ATLAS_MODULES_DIR` is not set, Atlas falls back to `<projectRoot>/modules/custom` for source-mode development.

## What Works in Installer Mode

- RME3 module manifest (`defineRunlyModule`)
- Module models (`defineModel`) and Runly ORM provisioning flow
- Module API routes, services, validators
- Module lifecycle operations (`sync`, install, uninstall, reset)
- Blueprint-driven views and pages (TABLE, FORM, DETAIL, CUSTOM)
- **Custom React components via the dynamic module bundler** — no web image rebuild required

## Dynamic Module Bundler

Custom modules can ship React components compiled at install time. The API server compiles `components/` using esbuild and stores the result. The frontend loads the bundle via dynamic `import()` at startup. No Vite rebuild or new web image is needed for module-local code changes.

### How it works

1. Place React components in the module's `components/` directory. In installer mode the module lives under `ATLAS_MODULES_DIR/<moduleKey>/`; in source mode it lives under `modules/custom/<moduleKey>/`.
2. Create `components/index.js` exporting an async `register` function (see contract below).
3. Call `POST /modules/<key>/install` (or `sync` if already installed).
4. esbuild compiles the bundle and stores it in the filesystem and Supabase Storage.
5. The frontend loads the bundle on next page load and calls `register(componentRegistry)`.
6. Registered components are resolved by blueprints using their registry keys.

### `components/index.js` contract

```js
// modules/custom/custom.mymodule/components/index.js
export async function register(registry) {
  if (typeof window === 'undefined') return

  const [
    { default: MyScreen },
    { default: MyBadgeCell },
  ] = await Promise.all([
    import('./MyScreen.jsx'),
    import('./MyBadgeCell.jsx'),
  ])

  registry.register('custom.mymodule:MyScreen',    MyScreen)
  registry.register('custom.mymodule:MyBadgeCell', MyBadgeCell)
}
```

Registry key convention: `<moduleKey>:<ComponentName>`

Use the project's default automatic JSX runtime. Do not add `/** @jsxRuntime classic */`,
`/** @jsx createElement */`, or `import { createElement } from 'react'` in custom module
components.

### Experimental: isolated custom components (Secure Runtime)

`IsolatedComponent` (`@runly/ui`) renders a module's custom component in a sandboxed, opaque-origin iframe served by `GET /secure-runtime/v1/frames/:key/:component` (only with `RUNLY_SECURE_RUNTIME=experimental`). The component talks to Runly only through `window.runly.call(operation, args)` over a private MessageChannel; the host checks every call against `allowedOperations` and the gateway. It is revoked on unmount and whenever `companyId` or `sessionKey` changes. Not for production modules yet: see `docs/architecture/adr-secure-module-runtime.md`.

### Available imports in components

There are two categories. Use **Category A** (external) whenever possible — it keeps module bundles small and avoids duplicate code.

#### Category A — External (shared with the web image, resolved via importmap, zero bundle weight)

| Import | What you get |
|---|---|
| `react` | `useState`, `useEffect`, `useCallback`, `useMemo`, `useRef`, `useContext`, `createContext`, `forwardRef`, `memo`, `Fragment` … |
| `react-dom` | `createPortal`, `flushSync` |
| `@tanstack/react-query` | `useQuery`, `useMutation`, `useQueryClient`, `QueryClient`, `QueryClientProvider` … |
| `zustand` | `create`, `useStore` |
| `@runly/ui` | **Full component library** — cards, inputs, forms, badges, tables, dialogs, datepickers, file uploaders, layout primitives, and the `Toaster` renderer (full list below) |
| `@runly/sdk` | `createRunlyClient` — Atlas API client factory |
| `@runly/validators` | Shared Zod schemas |
| `react-router-dom` | `useNavigate`, `useParams`, `useLocation`, `Link` … |
| `sonner` | `toast()` — trigger toast notifications programmatically |
| `lucide-react` | All Lucide icons (`Music`, `Play`, `Settings`, `Plus` …) |
| `recharts` | `LineChart`, `BarChart`, `PieChart`, `AreaChart`, `ResponsiveContainer`, `Tooltip`, `Legend` … |
| `qrcode` | Generación de QR: `toCanvas`, `toDataURL`, `toString` y `create` |
| `@zxing/browser` | Lectura de QR desde cámara, imagen o video con `BrowserQRCodeReader`; incluye `BrowserMultiFormatReader` |

#### Category B — Bundled by esbuild (works, but adds weight to the module bundle)

| Import | Notes |
|---|---|
| `react-hook-form` | `useForm`, `Controller` — prefer using `@runly/ui` Form components which already wrap it |
| `motion` (Framer Motion) | ~280 KB — use sparingly |
| `country-state-city` | Geo data helpers |
| Any package resolvable from the module's Node resolution chain | esbuild bundles it at install time |
| CDN: `https://esm.sh/<pkg>@<version>` | El import HTTPS se conserva y el navegador lo descarga en runtime; fija la versión y usa proveedores confiables |

> **Not available** in browser components: Node.js built-ins (`fs`, `path`, `crypto`), `exceljs`, `pdfkit`, `sharp` — use those in `api/` only.

> **Critical rule — React hooks:** Always import hooks as named imports:
> `import { useState, useEffect, useCallback, useMemo, useRef } from 'react'`
> Never do `import React from 'react'` and call `React.useState()` — causes
> `Cannot read properties of null (reading 'useState')` at runtime.

### Bundle lifecycle

| Trigger | Bundle action |
|---|---|
| `POST /modules/<key>/install` | Built automatically after install |
| `POST /modules/<key>/sync` | Rebuilt (skipped if source hash unchanged) |
| `POST /modules/<key>/reset` | Force-rebuilt |
| `POST /modules/<key>/uninstall` | Deleted |
| API boot | Missing bundles restored from Supabase Storage; installed modules with no bundle are auto-built |

Important distinction:
- Editing only files inside `modules/custom/<moduleKey>/` does not require publishing a new web image.
- Editing the shared module host/runtime in `apps/desktop` (importmap, external shims, externals wiring) does require publishing a new `web` image.
- Editing credentialed browser/API behavior in `apps/api` (for example CORS with `credentials: 'include'`) does require publishing a new `api` image.

Verify a bundle was compiled:

```bash
curl http://localhost:4010/modules/custom.mymodule/bundle.js
```

Force rebuild without reinstalling:

```bash
curl -X POST http://localhost:4010/modules/custom.mymodule/sync \
  -H "Authorization: Bearer $ATLAS_TOKEN"
```

---

## View Kinds and Blueprint Contracts

### TABLE — data grid with filters and actions

```js
import { defineView } from '@runly/module-engine'

export default defineView({
  key: 'mymodule.vehicle.list',
  kind: 'TABLE',
  version: '0.1.0',
  schema: {
    entity: 'vehicle',
    label: 'Vehiculos',
    component: 'RunlyTable',
    columns: ['plate', 'brand', 'model', 'year', 'status'],
    defaultSort: { field: 'plate', direction: 'asc' },
    filters: [
      { field: 'status', type: 'select', label: 'Estado' },
    ],
    actions: [
      { key: 'create', label: 'Agregar vehiculo', permissionKey: 'mymodule.vehicles.create' },
    ],
  },
})
```

### FORM — create / edit form

```js
export default defineView({
  key: 'mymodule.vehicle.form',
  kind: 'FORM',
  version: '0.1.0',
  schema: {
    entity: 'vehicle',
    label: 'Vehiculo',
    component: 'RunlyForm',
    sections: [
      { title: 'Identificacion', columns: 2, fields: ['plate', 'brand', 'model', 'year'] },
      { title: 'Estado y asignacion', columns: 2, fields: ['status', 'driverId'] },
      { title: 'Notas', columns: 1, fields: ['notes'] },
    ],
  },
})
```

#### Tabs and file fields (FORM and DETAIL)

- RunlyForm's sticky aside column (xl) sticks at the CSS variable `--form-sticky-offset` (default `1rem`);
  a screen with its own sticky header sets it on a wrapper (e.g. `[--form-sticky-offset:6rem]`). A
  screen-level submit button can target the form with `<button type="submit" form="<id>">` (RunlyForm `id` prop).
- `schema.tabs: [{ key, label }]` plus `section.tab: '<key>'` groups the flat
  `sections` list into tabs (RunlyForm and RunlyDetail). Tabs render only with
  2+ entries; a section without a known `tab` joins the first tab. The form
  keeps every tab mounted and jumps to the first tab holding a validation
  error. Sections stay flat so field extraction and the page-mode heuristic
  keep working.
- `visibleWhen` (`{ field, equals | notEquals | in | notIn | truthy }`) works on
  fields, sections and `schema.tabs[]` entries, evaluated against live form
  values (RunlyForm) or the record (RunlyDetail) through the shared
  `runly-renderer/visibility-rules.js`. Fields of hidden tabs/sections are not
  validated nor sent (stored values stay). Builder modules with required
  fields inside conditional elements get a generated
  `api/<entity>-visibility.js` so the API requires them only while visible.
- Builder same-module relations (`targetEntity`) get integrity from the
  generated API (`api/<entity>-relations.js`): targets must exist, be enabled
  and share the company (400 otherwise); disabling a referenced record follows
  each relation's `onDisable` (`restrict` -> 409 with the count, `setNull`,
  `cascade` through the child's own service) inside one transaction. List/get
  return `<field>__label` (the target's `labelField`), lists accept
  `?<relationField>=<uuid>`, and a layout section `{ type: 'related', source:
  { entity, field } }` renders as a detail-only `relation-list`.
- `schema.formMode: 'page' | 'sheet' | 'auto'` forces full page vs side sheet.
- Form field `type: 'custom'` + `component: '<registry key>'` renders a control
  owned by the screen: RunlyForm resolves it through `componentRegistry` and
  passes `{ field, value, onChange(next), error, initialData, values }`. The
  value is submitted like a relation (empty string becomes `null`). Used by the
  inventory item form for its purchase order / invoice pickers.
- Form: an `attachments` section with `placement: 'aside'` renders in the
  right sidebar. `mobileAfter: '<section id>'` (FORM and DETAIL sections) moves
  an aside section, below `xl` (FORM) / `lg` (DETAIL), to right after that main
  section instead of after all of them; columns are flattened with
  `display: contents` plus CSS `order`, so the section is mounted only once.
- A `file` form field with `filesPath` (plus `accept: 'image' | 'document' |
  'any'`, `camera`, `maxSizeMB`, `signedUrlPath`) renders `FileAssetField`: it
  uploads immediately and stores the FileAsset id. A DETAIL field with
  `type: 'file-asset'` renders a thumbnail (images) or a "Ver archivo" button.
- `schema.hero.signedUrlPath` and TABLE `image-asset` columns'
  `signedUrlPath` (`:id` template) resolve images through a module-scoped
  route instead of `/files/:id/signed-url`.
- Builder-made modules get these from `entity.layout` (see
  `docs/superpowers/specs/2026-09-27-rme3-builder-layout-media-design.md`);
  entities with a file field or an attachments section also get generated
  `/<slug>/<entities>/files` routes backed by `moduleContext.files`
  (`upload`, `list`, `link`, `remove`, `signedUrl`, bound to the module key).

### DETAIL — read-only entity detail

```js
export default defineView({
  key: 'mymodule.vehicle.detail',
  kind: 'DETAIL',
  version: '0.1.0',
  schema: {
    entity: 'vehicle',
    label: 'Detalle de vehiculo',
    component: 'RunlyDetail',
    sections: [
      { title: 'Vehiculo', fields: ['plate', 'brand', 'model', 'year', 'status'] },
    ],
  },
})
```

#### Detail presentation layer (opt-in)

A DETAIL `schema` may declare any of the keys below. Omit them all and the detail
renders as a plain stack of `label / value` sections (unchanged behaviour).

- `schema.hero` — `{ titleField, subtitleFields: [], statusField, statusMap?,
  imageField?, imageDocsPath?, fallbackIcon, accentColorField?, metaChips: [] }`.
  Renders `DetailHero` at the top and hands it the page actions (Volver /
  header actions / Editar). `imageField` is a file-asset id resolved to a signed
  URL client-side; if it is empty and `imageDocsPath` (a `:id` template) is set,
  the first `image/*` document at that path is used; otherwise the branded
  `fallbackIcon` panel shows, faintly tinted by `accentColorField`. `statusMap`
  maps a raw status value (e.g. `active` / a boolean) to a display label.
  `metaChips` entries are `{ field, label?, icon?, type? }`; `type: 'color'`
  renders a swatch.
- `schema.kpis` — `[{ label, field, type?, icon?, hrefTemplate? }]`. Renders
  `StatStrip`. `field` supports dotted paths; values are formatted with the same
  rules as detail fields (dates, `boolean` -> Si/No, currency, status pills).
- `schema.layout: 'two-column'` + `section.column: 'main' | 'aside'` — on `lg+`
  the body becomes a main column (2/3) plus an aside column (1/3). Default
  `column` is `main`.
- DETAIL field `type: 'document-link'` shows a related record of another module:
  the value is `{ number, path|href, statusLabel?, supplierName|sublabel? }`
  (monospace link, small status chip, muted subtitle) or `null` (muted
  `emptyLabel`). Used for the inventory item's order / invoice.
- On a `relation-card` section, `relationCard.avatarField` (a file-asset id) plus
  `relationCard.contactActions: [{ type: 'call', field }]` add an avatar
  (initials fallback) and `tel:` buttons.

#### Record page (hero, alerts, tabs)

- `hero.imageDocsPath` shows a photo gallery: a large photo, up to 5 thumbnails, "+N" and the viewer. People get a square photo. Without a photo a compact icon shows.
- `hero.fallbackIcon` (and TABLE `card.icon`) accepts a lucide name or `{ field, map: [["substring", "Icon"]], fallback }`. Matching is accent and case insensitive; the first match wins.
- `hero.metaChips` and `kpis` merge into one entry per field, max 9. Title, subtitle and status fields are dropped, and so are blank values unless `emptyLabel` is set. `metaChips` honour select options. Facts keep copy and filter buttons.
- A field shown in the hero is not repeated in the sections unless it has a `fieldAction`.
- `schema.alerts` follows the TABLE `alerts` rule (see the spec `2026-12-31-shared-record-screens-design.md`, section 8), plus `detail`, `action: { label, hrefTemplate | edit: true }` and `covers: [fields]` (default: the rule's own field). `covers` lists the facts the alert replaces.
- Tabs are derived when a hero exists and no `schema.tabs` is declared: Resumen, Bitácora, Fotos y archivos, Actividad and Relacionados, by section type. `section.tab: 'summary' | 'logbook' | 'files' | 'activity' | 'related'` overrides the type. `schema.recordTabs: false` turns them off. Fewer than two groups means no tabs. `logbook` is only reached through `section.tab`. A `component` section with `bare: true` is drawn without the section card and title, for components that draw their own cards.
- Blank fields are not drawn; they are listed in a "Sin llenar" row at the end of the summary. `visibleWhen` hides fields and sections.
- Colour values show a swatch and the Spanish colour name (`lib/color-name.js`).
- Photos open in the shared file viewer, which falls back to the original file when the resized copy fails.
- Host props: `RunlyDetail` `onFill` opens the edit form and enables the "Sin llenar" buttons, the alert edit actions and adding files. `extras` is `{ summary, activity, related }`. Files cannot be deleted from the record page.

#### Photos of a record (cover and order)

- An `attachments` section accepts `coverPath` (`.../:docId/cover`) and `reorderPath` (`.../reorder`, body `{ items: [{ id, sortOrder }] }`). With them each photo gets a menu (use as cover, move before, move after, move first) and can be dragged. The cover also has a button on the large photo of the record page.
- `coverLabel` names the cover in the UI, for example `"Foto de perfil"` for people. Default: "Portada".
- `RecordHeader` draws a menu that would hold one action as a direct button; "Más acciones" appears from two on.

#### List features of a TABLE (counters, export, filters in the URL)

- `schema.counters: { field, param?, options?, apiPath?, total? }` draws clickable counters above the list. Options default to those of the column `field`. The API returns the counts in `meta.counts`, or `apiPath` serves them.
- `schema.export: { apiPath, formats }` adds "Exportar". The endpoint receives the list's own query with `GET`, or `POST { ids }` for a selection (max 1000). One format and no selection downloads at once, without a menu.
- `schema.urlFilters: true` keeps the filters in the address, so an alert or a dashboard figure can link to the filtered list and Back restores it.
- Only Fleet declares `export` and `urlFilters` today. The Module Builder does not generate these keys.

### DASHBOARD — declarative analytics screen

Use `DASHBOARD` for no-code KPI, chart and recent-record surfaces. Its schema
declares `path`, title, a 12-column layout and widgets. Supported widget types
are `stat`, `chart` (`bar`, `line`, `pie`, `donut`) and `list`. Sources may use
`count`, `sum`, `avg`, `min`, `max`, one `groupBy`, safe filters and bounded
lists. Sources are restricted to models owned by the same module; the server
enforces entity read permission, company scope and soft-delete automatically.

See `examples/module-definitions/declarative-dashboard.json`. Do not place SQL,
Recharts props or functions in the schema.

### CUSTOM — full custom React screen

Use CUSTOM when TABLE/FORM/DETAIL renderers are insufficient. Requires a component registered via the dynamic bundle. No SCREEN_MAP entry needed.

**Module runtime and kit (2026-10-03, spec `2026-10-03-rme3-module-platform-v2`):** every CUSTOM component is rendered inside `ModuleRuntimeProvider` (`apps/desktop/src/shell/CustomViewHost.jsx`) carrying `moduleKey`, `token`, `companyId`, `apiBaseUrl`, `navigate` and the module's blueprints. Inside it, screens use `ModulePage`, `FormSection`/`FieldGrid`, `DetailHeader`, `EntityTable`/`EntityForm`/`EntityDetail` (thin wrappers over `RunlyTable`/`RunlyForm`/`RunlyDetail` fed with the entity's own TABLE/FORM/DETAIL blueprint) and `useEntityList`/`useEntityRecord`/`useEntityMutations` — no prop threading. Module components get their own Tailwind CSS (`GET /modules/:key/bundle.css`), so any utility class works. Public reference for authors: `docs/developers/componentes.md`; golden screens ship in the Builder ZIP under `docs/ejemplos/`.

**Three files are always required together:**

```js
// 1. views/dashboard.custom.js  — declares the route and component key
import { defineView } from '@runly/module-engine'

export default defineView({
  key: 'mymodule.dashboard',
  kind: 'CUSTOM',
  version: '0.1.0',
  schema: {
    path: '/app/m/custom.mymodule/dashboard', // full URL: matched against location.pathname
    component: 'custom.mymodule:MyDashboard',
    title: 'Dashboard',
  },
})
```

```js
// 2. components/index.js  — registers the component so the runtime can find it
export async function register(registry) {
  if (typeof window === 'undefined') return
  const { default: MyDashboard } = await import('./MyDashboard.jsx')
  registry.register('custom.mymodule:MyDashboard', MyDashboard)
}
```

```jsx
// 3. components/MyDashboard.jsx  — the actual React component
import { useState, useEffect, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  PageHeader,
  Card, CardHeader, CardTitle, CardContent,
  Button,
  EmptyState,
  Skeleton,
  buildApiHeaders,
} from '@runly/ui'

// CUSTOM components receive { token, companyId, apiBaseUrl, navigate, moduleKey }
// as props from BlueprintCrudScreen — never read tokens from localStorage.
export default function MyDashboard({ token, companyId, apiBaseUrl }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['mymodule.dashboard'],
    queryFn: async () => {
      const res = await fetch(`${apiBaseUrl}/mymodule/summary`, {
        headers: buildApiHeaders(token, companyId),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    enabled: Boolean(token),
  })

  if (isLoading) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-6">
        <EmptyState
          title="Error al cargar"
          description={error.message}
          action={<Button onClick={refetch}>Reintentar</Button>}
        />
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      <PageHeader title="Dashboard" description="Resumen general" />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle>Total</CardTitle></CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{data?.total ?? 0}</p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
```

**Key rules for CUSTOM components:**
- Import hooks as named imports: `import { useState } from 'react'` — never `React.useState()`
- Import UI from `@runly/ui` — all components in the library are available
- Use `useQuery` from `@tanstack/react-query` for API calls — it's external and available
- Every screen must start with `<PageHeader />`
- Use `<Skeleton />` for loading states, `<EmptyState />` for empty/error states
- File must be `.jsx` (not `.tsx` — TypeScript is not supported in module bundles)

`BlueprintCrudScreen` resolves `component` from the registry automatically.

Cell components used in TABLE blueprints (badge renderers, custom cells) do not need a CUSTOM view — register them and reference via `schema.columns[].component`.

---

## Module services (`moduleContext.services`)

Spec: `docs/superpowers/specs/2026-10-04-module-services-v2-design.md`. A module creates/reads/updates records of system modules (calendar, files, notifications, contacts, inventory, projects, ledger, fleet, pfm) **only** through this gateway — never `prisma` on their tables. Contract: `SERVICE_CONTRACTS` in `@runly/module-engine/contracts` (32 services; args schema, permission, `mutates`, `scope: 'own'`, `system`). Developer doc: `docs/developers/servicios-y-eventos.md`.

```js
// module.manifest.js — admin grants each one at install (Módulos > detalle)
consumes: { 'runly.calendar': ['events.create'], 'runly.notifications': ['notifications.send'] },

// api/*.js
const services = moduleContext.services.forRequest(c)
const event = await services.module('runly.calendar').events.create({ title: 'Visita', startAt, sourceEntityId: record.id })
```

- Checks in order: unknown 404 → company 400 → `system_not_supported` 403 → `service_not_granted` 403 → `permission_denied` 403 → `invalid_args` 422 (`error.fields`); ledger/fleet/pfm business rules → 400 `rejected`.
- Undeclared args are dropped; `null` clears optional fields on updates; `sourceEntityId` is a UUID (your record id).
- Every mutating service accepts `idempotencyKey` (returns the earlier result instead of writing again).
- `api/events.js` handlers receive `services` (= `forSystem`, no user): only contracts with `system: true`. Always pass an `idempotencyKey` there (delivery is at-least-once). It is never on `moduleContext`.
- Builder modules use the same services through `definition.automations` (see `rme3-module-compiler.md`).
- Developer Hub: `createServiceSimulator` (same contract) simulates them in memory.

---

## Module AI (`moduleContext.ai`)

The Route Loader injects `moduleContext.ai` into every module API factory
(`null` when the host has no AI). It exposes MirAI's tool loop and a
privacy-safe internet lookup (Tavily). Search is always user-initiated: the
assistant only calls the lookup tool when the user asks to search the internet
or accepts its offer to do so.

Declare which fields describe a record publicly in the manifest (identifying
fields such as serial, plate, VIN, owner, email, phone or notes are rejected):

```js
ai: {
  publicLookup: [
    { model: 'vehicles', publicFields: ['make', 'model', 'year', 'version'], topics: ['ficha tecnica', 'mantenimiento'] },
  ],
},
```

```js
export default function createRouter({ prisma, requirePermission, moduleContext }) {
  const ai = moduleContext.ai
  // ai.enabled, ai.publicLookupEnabled, ai.promptRule
  // ai.answerWithTools({ messages, tools, executeTool, actorProfileId })
  // ai.publicLookup.toolDefinition('vehicles') -> tool def ({ id, topic? }) or null
  // ai.publicLookup.createTurnBudget()         -> max 2 lookups per turn
  // ai.publicLookup.run({ model, record, topic, budget, companyId, actorId })
}
```

In `executeTool`, resolve the record by `id` with your normal company scope
(`prisma.$queryRaw`), then call `run`. Only the declared `publicFields` are
sent; each lookup writes an `AuditLog` row `<moduleKey>.ai.public_lookup`.
Append `ai.promptRule` to your system prompt whenever you offer the tool.
The UI side is `ModuleAssistantPanel` from `@runly/ui`.

## Don’t Guess Imports

These imports are guaranteed and should be used exactly as written:

| Need | Import |
|---|---|
| Toasts | `import { toast } from 'sonner'` |
| Page shell / cards / forms | `import { PageHeader, Card, Button, EmptyState, ErrorState, Skeleton } from '@runly/ui'` |
| Data fetching | `import { useQuery, useMutation } from '@tanstack/react-query'` |
| Routing | `import { useNavigate, useParams, Link } from 'react-router-dom'` |

If a component or function is not documented in this file or exported by `@runly/ui`, do not assume it exists.
Never import toast from `@runly/ui`.
The correct import is always `import { toast } from 'sonner'`.

## Troubleshooting CUSTOM Views and Bundles

- Missing `components/index.js`: the bundle cannot register your React components.
- Wrong `schema.component`: it must match the registry key exactly, for example `custom.mymodule:MyDashboard`.
- Wrong file extension: module UI files must be `.jsx`, not `.tsx`.
- Missing build: run `POST /modules/<key>/install` or `POST /modules/<key>/sync`, then verify `GET /modules/<key>/bundle.js`.
- Unsupported import: stay within the documented externals and supported bundled dependencies.
- Stale bundle cache: rebuild with `POST /modules/<key>/sync` and reload the page.

## @runly/ui Component Library

Import from `@runly/ui` in any component. All exports below are available.

For the visual identity rules (glass tiers, radius/z-index scales, brand-token usage, component decision tree, anti-patterns), see `docs/ai-context/design-system-guide.md`. Full audit and fix backlog: `docs/superpowers/decisions/2026-08-24-design-system-unification-audit.md`.

### Core primitives

| Export | Description |
|---|---|
| `Button`, `buttonVariants` | Action button with size/variant props |
| `AssistantWordmark` | Two-tone MirAI label: “Mir” inherits the text color, “AI” uses `var(--brand-primary)`. Accepts `className`; use for assistant names and headings, not flowing prose. |
| `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` | Content card container |
| `Badge`, `badgeVariants` | Status and label badge |
| `TypeBadge` | Accent-coloured pill (`accent` hex, e.g. file/asset type). Background/border derived via `color-mix` for light+dark. |
| `Separator` | Horizontal or vertical divider |
| `Skeleton` | Loading placeholder |
| `ProgressBar` | Determinate (`value` 0-100) or indeterminate (`value={null}`) progress bar for long-running background operations |
| `ProgressMeter` | Threshold-aware bar with an optional label/value row. `value`/`max`; `tone="auto"` colours green→amber (`warnAt`, default 0.8)→red (≥1). Use for budgets, quota, reorder points. |
| `StarRating` | Five-star rating. Display: `value` (0-5, fractional fills a partial star), `size` (`xs`/`sm`/`md`/`lg`), `label` (Spanish `aria-label` prefix, default "Calificación"). Input: pass `onChange(stars)`; renders a keyboard-accessible radiogroup (arrows, Home/End) with hover preview; `disabled` supported. Use for course/product ratings and reviews. |
| `RingProgress` | Circular SVG progress ring. `value`/`max`, `size`, `stroke`, `color`; renders `children` centred. Use for goals/completion. |
| `SectionCard` | Glass `Card` with a `title` (+ optional `description`, `action` slot) header and a body. Standardises the "titled card" pattern; `variant` passes through to `Card`. |
| `ImportStepIndicator` | Multi-step wizard rail. `steps` (`{ key, label, icon }[]`), `current` (active step key). Vertical rail on desktop (`sm:` and up), compact icon-only horizontal strip on mobile — keeps wizard chrome from eating width from step content like a review table. |
| `ImportResultDialog` | Post-import review dialog replacing the lone success toast. `items` (`{ line, name, status, message }[]`, status = `created`/`updated`/`skipped`/`warning`/`error`), `open`, `onOpenChange`, optional `title`, `extraSummary` (string badges), `filename` for the CSV export. Opens filtered on problem rows when any exist. |
| `ColumnMappingStep` | Generic import-wizard step that relates file columns to target fields. Props: `headers` (string[]), `rows` (objects keyed by header, used for sample values), `fields` (`{ key, label, group, required, hint }[]`), `mapping` (`{ [fieldKey]: header }`), `onMappingChange(next)`, `title?`. Groups fields by `group`, one `SelectField` per field with a "No importar" option, hides headers already used elsewhere, shows a check when mapped and a warning badge when a required field is unmapped. |
| `Avatar`, `AvatarImage`, `AvatarFallback` | User avatar with fallback initials |
| `DetailSkeleton`, `FormSkeleton` | Page-level loading placeholders shaped like a record detail (hero + KPIs + two columns) or a sectioned form. Use instead of `LoadingState` while a detail/form screen loads its record |
| `FormSaveBar` | Universal save/cancel bar for forms (RunlyForm uses it). `floating` (full page): sticky glass bar on phones; on `lg+` a bottom-right pill that slides in only while `dirty`/`submitting`/`forceVisible`. `floating={false}` inside Dialog/Sheet: always-visible buttons. `dock` (long full-page forms): the bar always sits in its natural place at the end of the form (buttons disabled while clean, so nothing moves); while `dirty` and that place is off screen, a small pill slides in at the bottom of the viewport (portaled to `<body>`, its Guardar calls `form.requestSubmit()`), and once the form end scrolls into view (IntersectionObserver on the docked bar) the pill fades out and the docked bar takes over. Respects `prefers-reduced-motion`. Render inside the `<form>`; skip it in sheets (they keep their fixed footer) |
| Field `icon` (RunlyForm/RunlyDetail) | Blueprint fields accept `icon` (any lucide name, PascalCase or kebab-case): RunlyForm shows it inside the input, RunlyDetail next to the label. Without it, the icon is inferred (`resolveFieldIcon`): strong type default (date, email, phone, currency, url), then the field name, then the Spanish label (`lib/field-icon-inference.js` rules: correo, telefono, puesto, direccion, estado...), then a generic per-type icon. Base fields (`TextField`, `NumberField`, `PasswordField`, every `Combobox` flavor) apply the same name/label inference when `icon` is omitted and a `label` is set; `icon={null}` opts out. Comboboxes whose options carry avatar/color/icon keep showing the selected option visual instead |
| `AuditTrail` | Record audit trail (who changed what and when; each entry shows up to 2 one-line plain-text diffs and opens `AuditEntryDialog` with every field's full before/after, markdown rendered; category/person filters; "Ver historial completo" Sheet). Reads `GET /activity/entity/:entityType/:entityId` (`before`/`category`/`actorId`). Blueprint detail section `type: "audit"`; generated RME3 details include it |
| `PersonAvatar` | Person photo (`src` = an API-embedded `avatarUrl`) with a name-colored initials bubble fallback; sizes `xs`/`sm`/`md`/`lg`. Use for every user/employee/actor mention. API side: `attachUserAvatarUrls` (`apps/api/src/lib/attach-user-avatars.js`) embeds `avatarUrl` from `avatarFileId` or a linked `userProfileId` |
| `PersonOption` | One person row for user pickers and access lists: `PersonAvatar` + name + `secondary` line (email by default) + optional `user.subtitle` + online dot (`user.online`). With `onSelect` it is a selectable button (flat fill + check when `selected`); without it, a plain row whose `trailing` slot holds actions such as "Quitar". Use it instead of hand-rolled user rows. API side: `attachPersonSubtitles` (`apps/api/src/lib/person-subtitles.js`) sets `subtitle` = "Puesto · Departamento" from HR, else the company role |

### Forms

| Export | Description |
|---|---|
| `Label` | Accessible form label |
| `Input` | Single-line text input |
| `Textarea` | Multi-line text input |
| `Checkbox` | Checkbox control |
| `TagsComboboxField` | Multi-value creatable tag input with suggestion dropdown (unlike `TagsField`, which is free-entry only); props `value` (string[]), `onChange`, `suggestions`, `onSearchChange`. Case-insensitive dedupe |
| `SegmentedControl` | Single choice among a few fixed options; props `options` (`{ value, label, description?, icon?, disabled? }`), `value`, `onChange`, `ariaLabel`, `size` (`"lg"` = 44px touch targets), `variant` (`"subtle"` for dense panels), `layout`: `"auto"` (default) one segmented row while the options fit the width the control really gets, a compact dropdown (selected value; menu with descriptions; selected description under the control) when they do not; `"scroll"` for navigation, view switches and filters (one row that scrolls, never collapses); `"dropdown"`, `"stack"` (all options with descriptions), `"row"`. Fit measured on an inert hidden copy of the row through one shared ResizeObserver (`lib/segmented-layout.js`); switching presentation keeps value and focus and never calls onChange. Keyboard: radio pattern in the row, Radix menu in the dropdown. Gallery `/app/ui-lab` (dev), test `pnpm test:ui:adaptive` |
| `StatusPill` | Operational state as icon + text on a soft fill that keeps WCAG AA in light and dark (use it instead of the solid `Badge` success/warning/destructive for small state labels); props `label` + `color` (the text is mixed toward the foreground so it stays readable in light and dark), or the older `tone` (`success`, `warning`, `danger`, `brand`, `neutral`); `icon` (lucide component), `size` (`md` / `sm`), `title` |
| `AlertPills` | Compact alert chips for a record or table row; props `alerts` (the evaluated list) and `max` (limits the visible pills). Used by `RunlyTable` alert columns and cards |
| `SortableList` | Drag-and-drop reordering with pointer, touch and keyboard (Spanish screen reader announcements); props `items`, `onReorder(nextItems)`, `renderItem(item, { dragHandleProps, isDragging, index })`, `getId`, `labelOf`, `disabled`, `layout` (`vertical` default, `grid` for tiles inside a caller-provided grid) |
| `DetailViewDesigner` | Company-wide editor for a DETAIL blueprint: cards in main/side columns, fields dragged between cards or to a "sin tarjeta" tray, module sections moved or hidden; props `open`, `onOpenChange`, `blueprint`, `view` (stored schema or null), `extraFields` (e.g. `custom:<id>` defs), `onSave(view)`, `onReset()`, `saving`. Apply the stored view with `applyDetailView(blueprint, view, extraFields)`; storage is `GET/PUT/DELETE /detail-views/:viewKey` (spec 2026-11-05-custom-detail-views) |
| `ChoiceCardGroup` | Single choice as selectable cards (radiogroup, flat-fill selection, rounded-md) for options that need a small visual; props `options` (`{ value, label, description?, icon?, preview?, disabled? }`), `value`, `onChange`, `columns` (2/3/4), `size` (`sm`/`md`) |
| `NumberStepper` | Numeric stepper `[-] value [+]` (rounded-md, commits typed text on blur/Enter, arrow keys step); props `value`, `onChange`, `min`, `max`, `step`, `precision` (decimals, default `0` = integers; accepts `.` or `,`), `label` (accessible name), `size` (`md` 44px touch targets / `sm` 36px), `disabled` |
| `WizardSteps` | Progress header for multi-step dialogs; props `steps` (`[{ key, label }]`), `current` (active step key), `onStepClick` (completed steps become clickable to go back). Phones show "Paso N de M" only. Used by the Builder's Crear módulo wizard |
| `CopyableValue` | Read-only label/value with a hover copy button; `mono` for RFC/ids, `copyable={false}` for descriptive values |
| `Switch` | Toggle switch |
| `Select`, `SelectTrigger`, `SelectContent`, `SelectItem`, `SelectValue`, `SelectLabel`, `SelectGroup`, `SelectSeparator` | Native select dropdown |
| `Form`, `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormMessage`, `FormDescription`, `useFormField` | React Hook Form wrappers |

#### FormFields (controlled — use inside a `<Form>` context)

| Export | Description |
|---|---|
| `TextField` | Controlled text input |
| `PasswordField` | Password with show/hide toggle |
| `TextareaField` | Controlled textarea |
| `MarkdownField` | Markdown editor |
| `NumberField` | Numeric input. `min` / `max` (also passed to the input): on blur an out-of-range value is clamped to the nearest bound, `onChange` receives `{ target: { value, name } }` and a short inline note explains it ("Se ajustó al máximo permitido (100)."). `min >= 0` implies `allowNegative={false}`; without negatives the `-` key and pasted negatives are blocked. `allowDecimal={false}` rounds decimals on blur. Clamp logic: `lib/number-bounds.js` |
| `CurrencyField` | Currency input with locale formatting |
| `DateField` | Date picker |
| `DateTimeField` | Date + time picker |
| `YearField` | Year-only picker |
| `Combobox` | The single select/combobox engine; every field below is a preset over it, and all of them accept its props. Options: string or `{ value, label, disabled, group, icon, avatar (URL or {src,name}, initials fallback), color, description, hint, badge, keywords }`. Props: `multiple` (chips + checkboxes, `maxChips`), `clearable`, `searchable` (`true`/`false`/`"auto"` = more than 8 options), `onSearchChange` + `filter={false}` for remote search, `minSearchLength`, `loading`/`loadError`/`onRetry`, `onCreate` + `createMode` (`"search"`/`"empty-search"`), `createLabel`, `isCreating`, `missingLabel`, `emptyText`/`emptyDescription`, `onOpenChange`. Animated open/close, search box focused on open, sliding active highlight, match highlighting, grouped sections, results count, type-ahead when there is no search box, focus returns to the trigger |
| `SelectField` | `Combobox` preset for short fixed lists (`searchable="auto"`); `validate` runs on close; `className` styles the trigger; `aria-label` / `aria-labelledby` go on the trigger button (use them when there is no visible `label`, e.g. a select inside a table cell) |
| `ComboboxField` | `Combobox` preset, always searchable; use for read-only option sets |
| `CreatableComboboxField` | Searchable combobox that shows a "+ Crear «X»" row when the typed term doesn't match any option; calls `onCreate(name)` on select. Search is per word: every typed word must appear in the option `label` or its optional `keywords` string. Use `placeholder="Buscar o crear..."`. Preferred over `SelectField` whenever new entries are possible. |
| `CheckboxField` | Controlled checkbox |
| `SwitchField` | Controlled toggle switch |
| `RadioGroupField` | Controlled radio group |
| `TagsField` | Multi-value tag input |
| `PhoneField` | Phone number input with country prefix |
| `DropzoneField` | File drag-and-drop area |

### Navigation and layout

| Export | Description |
|---|---|
| `AppShell` | Main app layout: fixed sidebar + scrollable content |
| `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | Tab navigation (Radix). The base component now renders the animated pill style by default; use `ChipTabs` for controlled, colored, URL-persisted tab bars |
| `SectionIndex` | Scroll-spy section index for long forms/pages (`sections=[{id,label,icon,badge}]`); collapses to a jump `SelectField` below md |
| `Accordion`, `AccordionItem`, `AccordionTrigger`, `AccordionContent` | Collapsible sections (Radix accordion). Use `type="single" collapsible` on `Accordion` for one-open-at-a-time; wrap each section in `AccordionItem value="..."` |
| `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuSeparator`, `DropdownMenuLabel`, `DropdownMenuCheckboxItem`, `DropdownMenuRadioItem`, `DropdownMenuSub`, `DropdownMenuSubTrigger`, `DropdownMenuSubContent`, `DropdownMenuRadioGroup`, `DropdownMenuShortcut`, `DropdownMenuGroup`, `DropdownMenuPortal` | Dropdown / context menu |
| `Breadcrumb`, `BreadcrumbList`, `BreadcrumbItem`, `BreadcrumbLink`, `BreadcrumbPage`, `BreadcrumbSeparator`, `BreadcrumbEllipsis` | Breadcrumb navigation |

### Data display

| Export | Description |
|---|---|
| `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableHead`, `TableRow`, `TableCell`, `TableCaption` | HTML table primitives |
| `DataTable` | Feature-rich sortable/filterable table. `toolbarStart` adds custom filters (e.g. `DateRangeFilter`) after the search box and `toolbarActions` renders the screen primary action at the right end of the search/filter row (wraps on mobile). Optional Tabla/Tarjetas toggle: `viewModes` (e.g. `['table','cards']`) + `renderCard(row)` + `viewStorageKey` (persisted) or controlled `viewMode`/`onViewModeChange`, `defaultViewMode`, `cardGridClassName`; the switch sits in `FilterToolbar`'s `viewSwitch` slot and search, filters, pagination and empty/error/loading states are shared by both views. `filters` feed a `FilterMenu` by default (`filtersLayout="pills"` switches to `FilterBar` pills for 1-3 quick select/combobox/daterange filters): specs accept `type` (`select` default, `multiselect`, `toggle`, `daterange`, `combobox`) and compare `String(row[key])` (or `match(row, value)`) client-side, so add derived fields to rows for computed values. A spec carrying its own `value` + `onChange` is controlled (for server-side filters: `daterange` value is `{ [fromKey], [toKey] }` and onChange receives that object) and is not applied client-side. |
| `MediaGallery` | Reusable multimedia view (date/custom grouping, grid/cards/table, kind filter, selection, viewer). `{ items, resolveSignedUrl, onDownload, groupings, storageKey, views?, showKindFilter?, selectionActions?({ items, clear }), onOpenItem?(item) -> true if handled }`. Grid view: pinch (touch), Ctrl+wheel or the zoom buttons change the column count (persisted per `storageKey`); a toggle switches between uniform squares and a masonry "Mosaico" layout that keeps each photo's proportions (uses the `tilefit` image variant). Touch: long-press a tile to select; a tap toggles while a selection exists. Used by Inventario > Multimedia and the Archivos gallery mode. |
| `useColumnResize` + `ColumnResizeHandle` | Resizable table columns, widths kept in this browser's localStorage (`runly:table-widths:<key>`, never the database). Already wired into `RunlyTable` (key = blueprint key) and `DataTable` (`resizeKey`, else `viewStorageKey`, else the column ids). Width range 64-640 px; the first drag freezes every visible column so nothing jumps; double click on a handle restores automatic widths; arrow keys nudge when a handle is focused. For a hand-built table: `const r = useColumnResize('my-table')`, spread `r.tableProps(keys, extra)` on `<Table>`, `r.headerProps(key)` on each `<TableHead className="relative">` and put `<ColumnResizeHandle {...r.handleProps(key)} />` inside it. |
| `Pagination`, `PaginationContent`, `PaginationItem`, `PaginationLink`, `PaginationPrevious`, `PaginationNext`, `PaginationEllipsis` | Paginator |

### Overlays and feedback

| Export | Description |
|---|---|
| `Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`, `DialogClose`, `DialogPortal`, `DialogOverlay` | Modal dialog. Standard form: `<DialogContent size="md">` (never `sm` for forms), `<DialogHeader icon={LucideIcon} tone?>` (tinted icon tile + `DialogTitle` + `DialogDescription`), body as children, `DialogFooter` with Cancelar + primary action. `ConfirmDialog` takes the same `icon`/`tone`. |
| `Sheet`, `SheetTrigger`, `SheetContent`, `SheetHeader`, `SheetFooter`, `SheetTitle`, `SheetDescription`, `SheetClose`, `SheetPortal`, `SheetOverlay` | Slide-in panel |
| `PeekSheet` | Persistent, non-modal phone bottom sheet: a handle strip (the "peek", `peekHeight`, default 56) stays visible above `bottom` (CSS length, e.g. above a fixed action bar) and the panel expands over the page up to `maxHeight`. Tap/Enter/Space on the handle or drag it to toggle, Escape collapses; only the body scrolls (`overscroll-contain`) and it is `inert` while collapsed. Props `expanded`, `onExpandedChange`, `handle` (node), `label`, `bottom`, `maxHeight`, `peekHeight`, `className` (e.g. `lg:hidden`), `bodyClassName`, `modal` (while expanded the rest of the page is `inert`, Tab is trapped, focus moves in and returns to the handle on collapse; used by the POS comanda and cart). Use `Sheet` for modal tasks. Example: the inventory Escanear session list. |
| `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverAnchor` | Floating popover |
| `SyncStatusPopover` | One-icon Topbar site status (online/offline/syncing/pending) with a popover detail panel; `onReconnect` (resolves to the new online state) shows "Reintentar conexion" while offline, `onSyncNow` shows "Sincronizar ahora" while online |
| `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider` | Tooltip |
| `Toaster` | Toast notification renderer (mount once in app root) |
| `Alert`, `AlertTitle`, `AlertDescription` | Inline alert banner |

### Molecules and organisms

| Export | Description |
|---|---|
| `PageHeader` | Page title bar with actions slot. The actions slot wraps (`flex-wrap`) — pass a fragment or a `flex flex-wrap` container, never a non-wrapping `flex` div (its buttons clip off the right edge on mobile). Opt-in `collapseOnScroll`: once the content scrolls past ~12px the header animates into one thin row (back button, smaller inline title, actions on the right; eyebrow and description fade and fold away and become `inert`; padding shrinks; bottom border + shadow appear) and restores at the top. Detection is an IntersectionObserver sentinel rendered before the header (any scroll container, no scroll listeners); add `sticky` to stick to the top of its scroll container, which also reserves the lost height as bottom margin so nothing jumps. For a header above a separate scroll pane (split layouts), use `const s = useScrollCollapse()`, put `<div ref={s.sentinelRef} />` at the top of the pane and pass `collapseOnScroll collapsed={s.collapsed}`. Transitions use Tailwind `motion-reduce:transition-none`. The title stays the page `<h1>`. |
| `UnsavedChangesBar` | Sticky "you have unsaved changes" bar. Props: `message`, `saving`, `onDiscard`, `onSave`, `saveLabel`, `savingLabel`, `discardLabel`, `className`. Stacks vertically below `sm` (primary action on top) and clears the mobile bottom nav via `env(safe-area-inset-bottom)`. Use instead of hand-rolling a save/discard footer. |
| `ModuleAssistantPanel` | ChatGPT-style MirAI panel for a module assistant: full-height conversation list ("Nueva consulta", select, delete with `ConfirmDialog`) and a chat view that replaces the list (back arrow + title + optional `chatContext` chip). Props: `view` (`list`/`chat`), `subtitle`, `conversations` (`[{ id, title, meta? }]`), `conversationsError`, `conversationsLoading`, `activeId`, `onSelect`, `onNew`, `onDelete`, `onBack`, `onClose`, `chatTitle`, `chatContext`, `chatActions` (node on the single compact header row, before the close button; when set `chatContext` is hidden), `busy`, `headerClassName` (`pr-12` inside a `Sheet`), `children` (thread + composer). Data fetching stays in the module; header and composer stay fixed. Pair with `moduleContext.ai` (section "Module AI"). |
| `TemplateManager` | Manager of the file templates (Word, Excel, PowerPoint, PDF) of one documents-hub kind: list, upload (drag and drop) or blank document, suggested tags, field mapping against the kind schema, publish, default, replace, download, sample preview (also of drafts), soft delete. Props: `client` (SDK `runly.documents`), `token`, `kind` (`{ key, label, formats, schema }` from `listKinds`), `scopeKey?`, `canManage`, `onEditDocument?(template)` (open the file in the office editor; hides the action when omitted). Embed it in a module screen instead of building a template panel |
| `TemplateFieldReference` | Collapsible table of the tags a document kind accepts, built from `kind.schema`; props `kind` |
| `EmptyState` | Empty list placeholder with icon and message |
| `ErrorState` | Error display with retry option |
| `NotFoundState` | Full-area "no encontrado" (404) for a missing record, screen or module: brand-colored, never destructive. Props `title`, `description`, `detail` (monospace key), `back`/`home` (`{ label, onClick }` or element), `icon`, `code` |
| `StatCard` | KPI metric card with label, value, trend |
| `StatStrip` | Responsive key-figures strip — one bordered card with the items as divided columns (2 columns on phones). Consumed by `RunlyDetail` when the DETAIL blueprint declares `schema.kpis`. Items: `[{ key, label, value (node), hint, icon (lucide name), href }]`. |
| `DetailHero` | Redesigned entity-detail header: a representative image (or a branded fallback panel tinted by an accent colour) + title + subtitle + status pill + meta chips + an actions slot. Presentational only; consumed by `RunlyDetail` when the DETAIL blueprint declares `schema.hero`. |
| `RecordHeader` | Sticky header of a record screen (detail / create / edit): breadcrumb `crumbs`, `title`, `subtitle`, optional `badge` and `actions` (`placement`: `bar` always visible, `collapse` ghost button from `sm` up and inside "Más acciones" below, `menu` always inside "Más acciones", destructive last). Wraps instead of overflowing, so it fits narrow windows. `RunlyCrudView` uses it by default for create / detail / edit in page mode; pass `recordHeader={false}` to keep the plain `PageHeader`. Submit actions use `type: "submit", form: <formId>`. Opt-in `collapseOnScroll` (with the default `sticky`): same `useScrollCollapse` behaviour as `PageHeader` — breadcrumb and subtitle fold away, title shrinks, padding tightens and a shadow appears while scrolled. Every record detail passes `share={{ title, url?, content? }}`, which adds "Compartir" (link, QR, download); `url` omitted = current page, `url: null` = no internal link. |
| `FilterByValueButton` | Magnifier next to a detail value. `RunlyDetail` renders it for fields declaring `filterBy: { param, valueField? }` when the host passes `onFilterByValue({ param, value, label, displayValue, field })`; the host navigates to its list with `?param=value` (exact match, shown as a "Label: value" filter). `valueField` defaults to the field itself (use e.g. `brandId` for a `brandName` field). Used by runly.inventory. |
| `RunlyDetail` `fieldActions` | Prop `{ [fieldName]: ReactNode | (data) => ReactNode }`: extra controls (e.g. an icon button that opens a host dialog) rendered after a field value in `fields` sections, beside the `filterBy` magnifier. Used by runly.inventory for "Mover de área" on the `areaPath` field. Also: `mainExtra` / `asideExtra` are wrapped in a `flex flex-col gap-6` stack (same gap as the section columns), so host cards never touch; the wrapper hides itself when empty. |
| `CopyOnDoubleClick` / `useCopyValue` / `copyText` | Double click copies the displayed text (or `text`) to the clipboard and shows a "Copiado: ..." toast; blank values and "—" are ignored, links/buttons/inputs inside keep their behavior, the wrapper is `select-none` with a "Doble clic para copiar" title. `copyText` falls back to a hidden textarea + `execCommand` when `navigator.clipboard` is unavailable. `RunlyDetail` applies it to every value, hero chip and KPI when the DETAIL blueprint sets `schema.copyOnDoubleClick: true`. |
| `schema.kpis` identifier keys | A `kpis` entry also accepts `copyable` (copy button), `prominent` (larger monospace value) and `emptyLabel` (muted placeholder when blank), same semantics as the chip keys below. |
| `DetailHero` chips (extra keys) | A `hero.metaChips` entry accepts `copyable` (small copy button), `prominent` (larger, monospace value) and `emptyLabel` (the chip stays visible with this muted text when the value is blank). |
| `RunlyTable` `onRowOpen(row)` | Optional prop: double click on a table row / list row / card (ignored when it starts on a link, button, checkbox or input) and Enter on the focused row open the record; the row menu shows "Ver detalle". Off by default. The search box is debounced 300ms before calling the API. |
| `RunlyTable` `rowHref(row)` | Optional function returning the record URL. Titles become real links; Ctrl/Cmd + click or middle click open a new tab in the table, cards and list views. |
| `RunlyTable` `externalFilters` | Optional object of filter values (e.g. `{ areaId }`) that a parent screen drives after mount, such as a folder tree; merged into the table filters (page reset to 1) whenever its content changes. `initialFilters` only applies on mount. Used by the runly.inventory folder tree. |
| `RunlyTable` `schema.folders` | Folder tree beside the list: `{ param, apiPath, title?, allLabel?, noneOption?: { value, label }, idField, labelField, parentField, countField? }`. Folders come from `apiPath` (`data` array); the selection drives the `param` filter and is remembered with the list view. Building blocks: `FolderTreeDock`, `FolderTreePanel`, `useFolderTreeDock`, and the pure helpers in `@runly/ui/folder-tree`. |
| `SearchInput` | Search text field with icon |
| `FilterBar` | Horizontal filter control bar (pills). Lists built on `DataTable` now use `FilterMenu` instead; `FilterBar` stays for standalone screens |
| `FilterMenu` | One `Filtros` button (active-count badge) that opens a two-pane popover (categories left, options right; bottom sheet with two steps on mobile). Use it for 4+ filters, mixed types or mobile screens; use `FilterBar` pills only for 1-3 quick single-select filters. `{ filters, value, onChange }`; spec `{ key, label, type?: select (default) / multiselect / toggle / daterange (fromKey, toKey) / combobox, icon? (lucide component), options?: [{ value, label, icon? or color? }], allLabel?, description?, value?+onChange? (controlled, DataTable) }`. Value is a flat object (multiselect = string[], matched any-of). Example: `{ key: 'kind', label: 'Tipo', type: 'multiselect', icon: Shapes, options: [{ value: 'internal', label: 'Interno', icon: Users }, { value: 'contractor', label: 'Contratista', icon: HardHat }] }`. |
| _Migrating from FilterBar/MobileFiltersSheet_ | Replace `FilterBar` with `FilterMenu` (same `value`/`onChange` shape, so state, API params and deep links are unchanged), add `ActiveFilterChips` under the row and drop the duplicated `MobileFiltersSheet`. Keep `FilterBar` for 1-2 quick filters. `RunlyTable` (blueprint tables) renders `FilterMenu` + chips via `normalizeToFilterMenuSpecs`; blueprint filters accept `icon`, `multi` (only when the API takes several values) and options with `icon`/`color`. |
| `ActiveFilterChips` | Removable chips (`Tipo: Empleado`, `Tipo: Interno, Contratista` for several picks, with spec/option icons) for the active filters of a `FilterMenu`: `{ filters, value, onChange }`; renders nothing when none are active |
| `DateRangePanel` | Range picker body (presets + Desde/Hasta + calendar) extracted from `DateRangeFilter`: `{ from, to, onChange(from, to), layout: 'side' \| 'stacked' }` |
| `DateRangeFilter` | Date-range chip (presets + range calendar); what `FilterBar` renders for `type: 'daterange'`, usable standalone with `filter={{ key, label, fromKey, toKey }}` |
| `ChipTabs` + `ChipTabPanel` | Controlled colored chip tabs: `tabs=[{ value, label, icon, description, badge }]`, `value`, `onChange`, `tone` (`teal` default, `blue`, `violet`, `amber`, `rose`), `ariaLabel`, `descriptionMode` (`popover` default: a "?" info button at the end of the chip strip opening icon + title + description; `banner`: always-visible recuadro; `none`; legacy `showDescription={false}` = none). Solid active chip with a sliding indicator (translateX/width, reduced-motion aware), roving tabindex + arrow/Home/End keys, horizontally scrollable on mobile, and an optional description (see `descriptionMode`). Render content with `<ChipTabPanel value active>` (fades/rises in, unmounts when inactive). Persist the selection in the URL with the module's `usePersistedTab` pattern. |
| `FilterToolbar` | Filter row for list screens: `{ search, filterSpecs, filterValue, onFilterChange, start, actions, viewSwitch }` (menu API: search + `FilterMenu` + chips row) or the legacy `{ filters (node), activeCount, onClear }`. One row on desktop (search, filters, actions); on mobile it shows the search plus a `Filtros` button (with the active-filter count) that opens the filters in a bottom sheet. Mobile actions row: the LAST action is the primary (fills the row), earlier ones are secondary and should be icon-only (label in a `max-sm:sr-only` span + `aria-label`/`title`). |
| `ToggleFilter` | Pill toggle for boolean filters: `{ label, checked, onChange }`. Meant to live inside `FilterToolbar` `filters`. |
| `ListPager` + `usePagedList` | Client-side paging for in-memory lists/cards ("1–12 de 40 < 1 / 4 >"); hidden for a single page |
| `DynamicTable` | Blueprint-driven table renderer |
| `DynamicForm` | Blueprint-driven form renderer |
| `ActionMenu` | Row action dropdown button |
| `ToolButton` | Icon-only editor tool button with tooltip label and optional `shortcut` kbd; `active` paints the brand fill and sets `aria-pressed`; `tone="soft"` tints it instead (editors where several toggles can be on). Props: `label`, `shortcut?`, `active?`, `tone?`, `side?` (tooltip side), plus `Button` props. Used by the Canvas and Studio editors. |
| `SliderRow` | Labelled range with a 44px touch lane; tapping the value resets to `zero`. Props: `label`, `value`, `min`, `max`, `step?`, `zero?`, `format?`, `disabled?`, `onChange`, `onStart?`/`onCommit?` (bracket one drag or key burst, e.g. one undo step). Keeps the local value until an asynchronous owner echoes it back. Used by the image editor and Studio photo/text tools. |
| `ConfirmDialog` | Confirmation dialog with destructive variant |
| `BackButton` | "Back" arrow for headers and sub-panels: 44px touch target on phones (pulled into the gutter, layout unchanged), compact 32px on md+. Props: `onClick`, `label` (default "Volver"), `className`, `iconClassName`. |
| `MiraiAvatar` | MirAI identity mark (SVG): brand-tinted orb with a friendly visor face, AI spark and orbit ring; follows `--brand-primary`. Props: `size` (px, default 40), `animated` (slow blink + spark twinkle, off under reduced motion), `title`. |
| `ContactPicker` | Contact search and select picker |
| `FileCard` | File display card with metadata |
| `FileUploader` | File upload widget with progress |
| `FileViewer` | File preview (PDF, image, etc.) |
| `AttachmentsPanel` | File attachments list panel |
| `LinkedTasksPanel` | Tasks linked to a record (list + quick create); host supplies `tasks`, `onCreate(title, { onSuccess })`, `onOpenTask(task)` |
| `PublicLinksPanel` | Public links of one module resource: list (status, uses, expiry), create, copy, QR and revoke. Props: `apiBaseUrl`, `token`, `companyId`, `moduleKey`, `resource`, `recordId`; optional `api` (`{ list, create, revoke }`, links with `path`) lets an official module use its own endpoints (runly.canvas board links, runly.files file links); optional `modes` (`[{ value, label }]`) adds a mode picker to the create dialog and a mode badge per link. See `rme3-public-links.md`. |
| `ShareLinkDialog` | Create-one-link dialog (label, expiry, max uses, optional `modes` picker sent as `mode`) used by `PublicLinksPanel`; `onCreate(payload)` must return the link. |
| `RecordShareDialog` | Share dialog for a record: props `open`, `onOpenChange`, `title`, `url`, `children` (second section, "Enlaces sin cuenta": the links that need no account). Shows the link, QR and download; opened by `RecordHeader` `share`. |
| `PublicLinkFrame` | Branded frame for public pages opened by a link: company logo/name header and Runly footer. Prop: `publicLink` (from the page props), `title`. |
| `RunlyCrudView` `extraDetailActions` | Host-provided detail actions `[{ key, label, icon, onClick(record) }]`; used for the public-links "Compartir" action. |
| `RunlyCrudView` `recordHref(id)` and `shareContent(record)` | `recordHref` gives each record its URL (list links and the share link). `shareContent(record)` returns the module's links usable without an account, or `null`. |
| `RunlyCrudView` `detailExtras(record)` | Returns the `extras` for the record page: `{ summary, activity, related }`, passed to `RunlyDetail`. |
| `RunlyDetail` `onFill` and `extras` | `onFill` opens the edit form and enables the "Sin llenar" buttons, the alert edit actions and adding files. `extras` is `{ summary, activity, related }`. |
| `RecordHeader` `titleOnScroll` | Prop for the title shown in the sticky record header. |
| `RecordSplitView` + `RecordListPane` | List of records beside the open one when the content area is at least 1180 px wide. `RunlyCrudView` (page mode with `recordHref`) uses them by itself; `splitView={false}` opts out. Shares the saved search, filters and sort of `RunlyTable`. |
| `RecordScreenSplit` | Desktop only (`apps/desktop/src/components/RecordScreenSplit.jsx`): the same list for detail screens that do not use `RunlyCrudView`. Props `blueprint` (the list's TABLE), `storageKey`, `listPath`, `activeId`, `children(showListAction)`. Keep it outside the loading branches and key the record by id. |
| `RunlyCrudView` `listBlueprint` | TABLE for the list beside the record when it is not `tableBlueprint`. |
| `useRecordViewDesign(viewKey, blueprint, { canDesign?, extraFields? })` | Desktop only (`apps/desktop/src/hooks/useRecordViewDesign.jsx`): "Personalizar vista" for a record screen. Returns `{ blueprint, action, dialog, view, open }`. Register the key in `DETAIL_VIEWS` (`apps/api/src/routes/detail-views-routes.js`); `write: null` = company admins only. |
| `StatusCounters` | Row of counters that filter the list below. Props: `items` `[{ value, label, count, color?, percent? }]`, `active`, `onSelect(value)`, `isLoading`, `skeletonCount`. TABLE blueprints use `schema.counters` instead. |
| `RecordContextMenu` | Right-click on a card or row opens the same actions as its "..." button. Already inside `RunlyTable`, cards, list and grid; links, inputs and selected text keep the browser menu. |
| `menuIconFor(label)` | Icon for a menu item from its Spanish verb ("Editar", "Mover"...). `DropdownMenuItem`, `ContextMenuItem` and `ActionMenu` use it when the item is plain text; pass your own icon to override it. |
| `RunlyCardSkeleton` | Loading shape of one record card. Use `DetailSkeleton` for a record page and `FormSkeleton` for a form; never a bare "Cargando...". |
| Glass material (CSS classes) | `surface-card` is translucent glass inside the shell, over the ambient light of the module colour; do not paint a solid background over it. `surface-lift` raises a clickable card on hover, `glass-chip` / `glass-chip-light` are labels over photos, `media-placeholder` is the tinted box for a record without a photo, `skeleton` is the loading shimmer. Blur is only for surfaces that float (menus, sheets, headers with content under them). POS keeps its own look. |
| `PageHeader` `context` | What the screen belongs to when the breadcrumb does not say it (event, course, role). `eyebrow` is no longer drawn in the default and collapsing layouts. |
| `DocumentsPanel` | Documents list panel |
| `ImageViewer` | Image lightbox |
| `ThemedEmojiPicker` | Emoji picker themed with Runly tokens (native emojis, compact grid of ~9 per row at 300px, no preview). Props: `onEmojiClick(emojiData)` (`emojiData.emoji` is the character), `width`, `height`, `className`, `style`, `dark` (force a theme; defaults to following the app). Scrolls correctly inside a `Popover` opened from a `Dialog`/`Sheet`. Use it instead of importing `emoji-picker-react` directly (the library is lazy-loaded on first render). |
| `IconLibraryPanel` | Full lucide icon library picker: Spanish search (labels + keywords), checkable curated categories, and every lucide icon under "Todos los iconos". Props: `value` (kebab-case lucide name), `onChoose(name)`, `color` (selected tile color; defaults to primary), `gridClassName` (set a max height), `placeholder`. Place it inside a `Popover`/`Dialog`. Used by note icons and canvas hotspots. Prefer it over emojis for entity icons. |
| `IconGlyph` | Renders a lucide icon by kebab-case name (`name`, `className`, `strokeWidth`, `style`); pairs with `IconLibraryPanel`. `isKnownIcon(name)` tells whether a stored value is a lucide name. JSX-free registry + catalog are also importable from `@runly/ui/icons` (engines, node tests). |
| `useGeoData({ cities })` | Lazy-loads `country-state-city` data and returns `{ Country, State, City }` (each `null` until loaded). Countries + states (~650 KB) load on mount; cities (~8 MB) only when `cities: true`. Never import `country-state-city` statically: it would land 8.7 MB in the chunk shared by every screen. `AddressFieldsSection` already uses it. |
| `ImageUploader` | Image crop and upload widget |
| `ImageSourceSheet` | Camera-vs-gallery picker for touch devices — gate with `useCoarsePointer()`; on a fine-pointer device just open a plain `<input type="file">` directly instead. Props: `open, onOpenChange, onPickFile, accept?`. |
| `CameraCaptureDialog` | Desktop webcam capture (`getUserMedia`, capture, retake, confirm; stops the stream on close; inline error + file fallback). Props: `open, onOpenChange, onCapture(file), fileName?`. |
| `SignaturePad` | Hand-drawn signature capture (pointer events: mouse, pen, touch), "Limpiar firma" button, baseline guide. The surface keeps a fixed 5:2 aspect ratio (full width, max height `height`) on a high-DPI canvas; strokes are stored in normalized 0..1 coordinates and repainted on resize/rotation/zoom without distortion. Theme-aware surface (muted/border tokens, strokes in the foreground color). Export: the strokes are cropped to their bounding box (small padding), scaled uniformly and centered into a fixed 600 x 240 transparent PNG with a constant ~4 px stroke in `exportColor`, so every signature has the same size on any device (pure helpers in `packages/ui/src/lib/signature-strokes.js`). `initialImage` shows an existing signature read-only; with `allowRedraw` (default true) it adds "Volver a firmar". Props: `label?, hint?, onChange(pngDataUrl or null), disabled?, height? (max height, 240), strokeWidth?, exportColor? (#111827), initialImage?, allowRedraw?, redrawLabel?`. Used by inventory custody records (resguardos), their public signing page and the saved signature in Mi perfil. |
| `AvatarCropDialog` | Profile-photo framing: shows the whole picture and a movable/resizable circular frame (drag, slider, +/-, arrow keys); resolves to a square File of `outputSize` px (default 1024). Props: `open, onOpenChange, file, onConfirm(file), outputSize?, busy?, title?`. |
| `ImageEditorDialog` | Full-screen image editor (tool rail + contextual panel; bottom tool bar and 44px targets on touch): crop with proportions, rotate / mirror / straighten (also two-finger twist), 10 preset filters with intensity, adjustments (brightness, contrast, saturation, warmth, vignette, blur), drawing (pen / marker / soft brushes, line, arrow, rectangle, ellipse, text with bold and background, eyedropper, select-move-recolor-delete of drawn elements), retouch brushes (blur, pixelate, lighten, darken, saturate, desaturate; `lib/imageFx.js`, painted into the photo and replayed from the document), added images as layers (move / scale / rotate by handles or pinch+twist, opacity, flip, duplicate, order), undo/redo (Ctrl+Z / Ctrl+Shift+Z), hold-to-compare with the original (button or `\` key), view zoom/pan (wheel, pinch, double click), discard confirmation. Rotation/flip/straighten carry annotations and layers along with the picture (`lib/imageGeometry.js`; a rectangle becomes a closed outline) and restart the crop. Non-destructive until a save callback runs. Props: `open, onOpenChange, src (CORS-readable URL), fileName?, mimeType?, onSave?(file), onReplace?(file) (adds "Reemplazar original" with a confirm), saveLabel?, title?`. Engine: `lib/imageEdit.js`, `cropRect.js`, `imageFilters.js`, `imageLayers.js`, `imageAnnotations.js`; hooks `useImageEditorHistory`, `useStageGestures`. `AdvancedFileViewer` shows "Editar" on every FileAsset image by default: the app provides `ViewerImageEditingContext` ({ saveCopy, replace }, wired in `apps/desktop/src/providers/ImageEditingProvider.jsx`) which calls `POST /files/:id/image-copy` and `/image-replace`. The API reuses the Office access rules in image mode (`office/access.js` `imageEdit`), so each owning module (inventory, HR, contacts, tasks, files, LMS) decides who may edit; after a save the provider dispatches `window` event `runly:files-changed` (useAttachmentsController reloads open galleries); replace keeps the previous content as a `FileAssetVersion`, copy keeps the entity/folder/scope and re-links inventory items; PUBLIC images are rejected (their link would change). Pass `imageEditing={false}` to the viewer for non-editable files (chat attachments, avatars, attendance evidence); `onSaveEditedImage` / `onReplaceEditedImage` / `editedImageSaveLabel` props override the context handlers. |
| `FileAssetField` / `FileAssetValue` | Uploading file field whose value is a FileAsset id (`filesPath`, `signedUrlPath`, `accept`, `camera`, `maxSizeMB`, `uploadFields` (extra form fields such as `entityType`/`entityId`), `apiBaseUrl`, `token`, `companyId`), and its read-only display. Camera uses `ImageSourceSheet` on touch and `CameraCaptureDialog` on desktop. |
| `SwatchField` | Pick an accent colour from a small preset palette (`swatches` prop: hex strings or `{ value, name }` so each color is announced by its name; defaults to `DEFAULT_SWATCHES`). Use instead of a raw `<input type="color">` when only a themeable accent is needed. |
| `DatePickerField` | Standalone date picker |
| `PageFooter` | Pagination footer under a table: default 10 rows, picker 10-50 in steps of 10 plus "Todos" (`PAGE_SIZE_ALL`, `lib/page-size.js`); `RunlyTable` loads every page when "Todos" is on. Pass `onPageChange(pageIndex)` for the numbered pager (arrows, first/last page, pages around the current one, direct jump; compact window below `sm`, helper `lib/page-window.js`); without it the footer shows "Pagina X de N". `hideCount` drops the record count (lists with unknown total, e.g. `pageCount = hasNext ? page + 1 : page`) and centers the pager; `compact` uses the narrow numbered window for 300px side panels (Studio). `DataTable` always passes it; `RunlyTable` (`TablePaginationFooter`) and `ListLayout` use the same `PageNumbersNav` (`components/PageNumbers.jsx`) |
| `BrandFooter` | Branded footer with logo |
| `ModuleNavIcon` | Renders a module/navigation `icon` name as a component. Resolves against the full lucide set plus legacy aliases and the custom `FleetVehicle` glyph; falls back to `Box`. Backed by `resolveModuleIcon(name, { fallback })` / `getModuleIconComponent(name)` (returns `null` when unresolved, for initials fallback). Single source of truth for the command palette, module sidebar, and module cards. |

### Atlas blueprint renderer

| Export | Description |
|---|---|
| `RunlyTable` | Renders TABLE kind blueprints. `sortable: true` columns sort from the header (click cycles asc/desc/none; list/grid views get a sort menu). Filters accept `type: 'daterange'` (sends `${key}From`/`${key}To` as YYYY-MM-DD, override with `fromKey`/`toKey`). List/grid cards use the link column as title, an `image`/`image-asset` column as photo, optional `schema.subtitleField` under the title, optional `schema.statusField` as the badge (default: a status/estado/published column) and `schema.cardMedia: 'avatar'` to show the photo as an avatar beside the title (initials fallback) instead of a cover. `type: 'image'` columns holding a pre-signed thumb URL accept `avatarLabelField` (initials without photo) and `avatarUserField` or `avatarSignedUrlPath` (e.g. `/contacts/:id/avatar/signed-url`, :id = row id) to open the full-size photo; array values render comma-separated. Alerts: optional `schema.alerts` entries `{ field, equals, in: [], blank: true, label, tone }` (`tone` is `bad`, `warn` or `info`; `equals`, `in` and `blank` are alternative matchers) are evaluated per row (a field the API did not send never matches); a column `type: 'alerts'` shows them in the table ("first alert, then +N"), and cards and list show them in their own place. A column `subtitleFields: []` adds a muted second line in the table cell. `schema.card = { subtitleFields: [], facts: [] (max 4), footer: { start, end } }` chooses what cards and list show, including columns hidden in the table. `options[].color` colours the status the same way in table, cards and list. Without these keys columns and order are unchanged. A column `text: (row) => string` (host blueprints only, functions do not survive JSON) is what cards, list, side pane and CSV export show; the table cell keeps using `component`. A `currency` value that is null or empty renders "—", 0 renders as money. `schema.defaultFilters` is the view opened when none is remembered (`RunlyTable` and `RecordListPane`); it does not count as filtered, and with it any non-null `initialFilters` (even all blank) is a deep link. |
| `RunlyForm` | Renders FORM kind blueprints |
| `RunlyDetail` | Renders DETAIL kind blueprints |
| `RunlyCrudView` | Combined list + form + detail view |
| `RunlyCardView` | Card grid alternative to RunlyTable |
| `RunlyDashboard` | Declarative DASHBOARD renderer |
| `RunlyKanban` | Declarative KANBAN renderer with pointer, touch and keyboard drag/drop; read-only ACL fallback |
| `RunlyRecordsView` | Runtime entry for the CARDS / CALENDAR / TIMELINE / REPORT view kinds: queries `POST /modules/:key/records-view/query` (month range for CALENDAR) and delegates to the renderers below. Routed by `schema.path` in `BlueprintCrudScreen` like KANBAN |
| `RunlyCardsView` | CARDS renderer: responsive card grid (title, subtitle, description, badge, image via signed URL) |
| `RunlyCalendarView` | CALENDAR renderer: Monday-first month grid with color legend; agenda list on phones |
| `RunlyTimelineView` | TIMELINE renderer: records on a vertical line grouped by day |
| `RunlyReportView` | REPORT renderer: grouped rows with 1-6 measures, relative bar and totals footer |
| `BulkActionBar` | Multi-select action toolbar |
| `CostsSummaryPanel` | Labour vs parts proportion bar for a costs section (the amounts stay as fields); renders nothing at zero |
| `normalizeSpanishLabel` | Label normalization helper |
| `shouldUsePageMode` | Layout mode helper |

### Responsive patterns

| Export | Description |
|---|---|
| `ViewModeSwitch`, `getStoredViewMode` | Table/card toggle with localStorage persistence |
| `MobileFiltersSheet` | Mobile filter slide-in panel |
| `ListLayout` | Responsive list container |
| `SwipeableRow` | WhatsApp/Telegram-style swipeable list row (touch only; inert on non-coarse pointers). `rightActions` (tray revealed on left-swipe), `onFullSwipeRight` + `fullSwipeLabel`/`fullSwipeIcon`/`fullSwipeTone` (right-swipe past threshold), `onLongPress`, controlled `open`/`onOpenChange`. Axis-locked so vertical list scroll is never hijacked. Pair with `ContextMenu` for the desktop equivalent. |
| `SwipeBackStack` | Phone navigation stack (list -> detail) with iOS-style interactive back: `open`, `onBack`, `base`, `detail`, optional `onThresholdCross` (haptic tick). The detail slides in from the right; dragging from the left edge (28px) pulls it away with a parallax/scrim on the base; release past 35% or a flick completes. `ref.back()` runs the same exit animation for a header back button. Use only on phones; render the desktop layout separately. |
| `AdvancedFileViewer` | Full-screen file viewer (images, PDF, video/HLS, audio, XML/ZIP previews) with filmstrip: `open`, `onOpenChange`, `files`, `activeIndex`, `onIndexChange`, `onResolveSignedUrl`, `zIndex`, optional Office hooks. Desktop: right-click menu, wheel zoom, drag pan. Touch: long press opens an actions sheet (`ViewerActionsSheet`), swipe left/right changes file, swipe down closes, tap hides the chrome, images pinch/pan/double-tap (`useViewerTouchGestures`). Optional `onEditImage(file)` shows the same "Editar imagen" button for any image (including non-FileAsset URLs, where the built-in editor is unavailable) and just calls the host, which opens its own editor (e.g. runly.notes opens `ImageEditorDialog`). Optional `renderSidePanel(file, { getMedia })` returns a node shown beside (below on narrow screens) the player for videos, with a top-bar show/hide toggle; `getMedia()` is the live `<video>` (runly.chat uses it for the synced transcript, `TranscriptSyncPanel`). For images/PDF (`contentPanelKinds`) the same panel is a resizable right sidebar when there is room (width >= 900px, or a landscape phone) and an in-flow bottom sheet with compact/mid/expanded positions otherwise (`ViewerTextPanel.jsx`, `lib/viewer-sheet-snap.js`); both keep the zoom. `textMode` (`{ active, onChange, selectionCount, copySelection, copyAll }`, runly.files `FilesContentViewer`) adds the "Explorar / Seleccionar texto" switch: in select mode one finger never swipes, closes or opens the actions sheet, pinch still zooms, and Ctrl/Cmd+C copies the selected recognized text instead of the image. The viewer never closes on an outside interaction (toasts, menus, end of a drag); Escape closes the side panel first; while open the page has `overscroll-behavior: none` and ctrl+wheel cannot zoom the page. Optional `fileLinks(file) => [{ key, label, icon, onSelect }]` adds labelled top-bar buttons (and actions-menu entries) to where the file lives; the Home search passes "Ver en Archivos" and the owning record from `fileRecordLink` (runly.files `lib/file-origin-resolver.js`). |
| `VideoPlayer` | Video player with custom controls: `src` (MP4/WebM or `.m3u8` URL), `hlsManifest` (HLS manifest text with signed segments, wins over `src`), `poster`, `startAt` (resume, restarts when within 3 s of the end), `onTimeUpdate(currentTime, duration)`, `onPause(currentTime, duration)`, `onEnded(currentTime, duration)`, `onError`, `theater` + `onTheaterChange(bool)` (the theater button only shows with the callback), `className`, `title`. Play/pause, +-10 s, seek bar with buffered range, time, speed 0.5-2x, volume, fullscreen (iOS `webkitEnterFullscreen` fallback); controls auto-hide after 3 s while playing. Keys: space/k, left/right +-5 s, up/down volume, f, m. The forwarded ref is the `<video>` element. HLS through `useHlsPlayback`. Used by runly.lms lessons and the lesson editor preview |
| `ContextMenu`, `ContextMenuTrigger`, `ContextMenuContent`, `ContextMenuItem`, `ContextMenuCheckboxItem`, `ContextMenuRadioItem`, `ContextMenuLabel`, `ContextMenuSeparator`, `ContextMenuShortcut`, `ContextMenuGroup`, `ContextMenuPortal`, `ContextMenuSub`, `ContextMenuSubContent`, `ContextMenuSubTrigger`, `ContextMenuRadioGroup` | Right-click / long-press context menu (Radix-backed, same visual language as `DropdownMenu`). Anchored at the pointer instead of a trigger element. |

### Hooks

| Export | Description |
|---|---|
| `useAttachmentsController` | Manages file attachment list state |
| `useIsMobile` | `boolean` — true below the given breakpoint (default 768px), updates on resize |
| `useScrollCollapse` | `{ sentinelRef, targetRef, collapsed }` — IntersectionObserver sentinel state behind `PageHeader`/`RecordHeader` `collapseOnScroll`. Options: `enabled`, `threshold` (px, default 12), `reserve` (keep the header's lost height as bottom margin on `targetRef`). The sentinel cancels its own height and its parent's flex/grid gap |
| `useLongPress` | `useLongPress({ onLongPress, delay=450, moveTolerance=10, disabled })` → pointer handlers; fires after a stationary press, cancels on move/scroll, ignores interactive targets, vibrates |
| `useDayDrag` | `useDayDrag({ onDrop(item, from, target), disabled, targetAttr="data-drop-day" })` → `{ drag, onPointerDown(event, item, from), wasDrag() }`; drag a chip onto a cell carrying `targetAttr` (numeric values come back as numbers). Touch lifts after a 350 ms hold (vibrates) so swipes still scroll; mouse drags past 4 px. `drag` = `{ item, from, x, y, over }` for a ghost and the drop highlight; call `wasDrag()` in the chip's click to skip the click that ends a drag. Used by the Projects and Calendar week grids |
| `useSwipeToReply` | `useSwipeToReply({ onReply, threshold=64, direction, disabled })` → `{ handlers, translateX }`; fires only on a horizontal drag past the threshold, yields to vertical scroll |
| `useHlsPosterFrame` | `useHlsPosterFrame(key, manifestText, { enabled, width=480 })` → `{ frame, loading }`; grabs one JPEG data-URL frame from an HLS manifest (segments already signed) for card thumbnails. Pass `enabled` = "is visible"; cached per `key` for the session, at most 2 extractions at once |
| `useHlsPlayback` | `useHlsPlayback(videoRef, src, onFatalError)` → `ready`; attaches an HLS source (a `.m3u8` URL or a `blob:` URL of manifest text with signed segments) to a `<video>` ref. hls.js is lazy-loaded and tried first; native HLS (Safari/iOS) is the fallback. Used by `AdvancedFileViewer` (call recordings) and runly.lms video lessons |
| `captureVideoFrame` | `await captureVideoFrame(fileOrUrl, seconds?)` -> JPEG `Blob` (at most 1280 px wide). Accepts a File/Blob, a CORS-enabled URL, or a loaded `<video>` element (current frame when `seconds` is omitted). Without `seconds` it takes min(10% of the duration, 5 s) (`chooseFrameTime`). Rejects when the video cannot be decoded or the canvas is tainted. Used by runly.lms for automatic lesson thumbnails and "Usar este fotograma" |
| `formatVideoTime`, `chooseFrameTime` | Pure helpers: `formatVideoTime(seconds)` -> `m:ss` / `h:mm:ss`; `chooseFrameTime(duration)` -> the automatic thumbnail time |
| `loadFfmpeg` | `await loadFfmpeg()` → `{ ffmpeg, fetchFile }`; ffmpeg.wasm with the core self-hosted under `/ffmpeg/` (lazy, ~30 MB on first use). The caller calls `ffmpeg.terminate()`. Used by runly.lms to remux large videos into HLS in the browser |
| `cn` | Tailwind class merge utility (from `lib/utils`) |
| `useCrudRoute(basePath)` | Desktop-only hook (`apps/desktop/src/hooks/useCrudRoute.js`) for screens built on `RunlyCrudView`. Returns `{ handleNavigate, recordHref }`; opening a record adds a history entry so Back returns to the list, and leaving a form replaces it. |

### runly.notes editor blocks (system module, not a module-author API)

The notes editor (`apps/desktop/src/modules/runly.notes`) registers custom TipTap nodes in `lib/editor-extensions.js` (`buildExtensions`, same list for editable and read-only editors): `pageBreak` (explicit page break, Ctrl+Enter), `tableOfContents` (live list of real headings) and `entityReference` (inline chip to an ERP record, picked from the toolbar or the `/` menu; stored in `note_references` for backlinks). Notes can also nest as sub-pages (`parent_note_id`, at most 3 levels); sharing and archiving a parent cascade to its sub-pages. Per-viewer, per-note preferences (paged view, spellcheck) live in localStorage and never reach the API.

---

## Frontend Libraries Available in the Published Web Image

These libraries ship in every published Docker web image. Custom module components can
use all of them without rebuilding the image when the change stays inside the module
itself.

**Category A (external/shared — no bundle weight):**
`react`, `react-dom`, `@tanstack/react-query`, `zustand`, `@runly/ui`, `@runly/sdk`,
`@runly/validators`, `react-router-dom`, `sonner`, `lucide-react`, `recharts`,
`qrcode`, `@zxing/browser`

**Category B (bundled by esbuild into the module bundle):**
`react-hook-form`, `motion`, `country-state-city`, `@supabase/supabase-js`

Authoritative source of all included packages: `apps/desktop/package.json`

---

## AI Assistant Prompt Starter

Use this instruction before generating module code:

> Read `AGENTS.md`, `docs/ai-context/rme3-modules.md`, and `docs/ai-context/rme3-runtime-capabilities.md` first.
> Follow RME3 rules exactly.
> Custom React components in `components/index.js` are compiled at install time by esbuild and are available without rebuilding the web image — no image rebuild is ever needed for module UI.
> Use the normal automatic JSX runtime. Do not add `/** @jsxRuntime classic */`, `/** @jsx createElement */`, or `import { createElement } from 'react'` in module components.
> Never import `toast` from `@runly/ui`; use `import { toast } from 'sonner'`.
> Prefer blueprint-driven UI (TABLE, FORM, DETAIL kinds) and existing `@runly/ui` primitives whenever possible.
> Use CUSTOM kind blueprints when a screen requires logic that TABLE/FORM/DETAIL cannot express.
> Do not add entries to SCREEN_MAP for new custom modules — use CUSTOM kind views instead.
>
> **UI-first rule:** Never use native HTML form elements (`<select>`, `<input>`, `<textarea>`) — always use the `@runly/ui` equivalent. For any searchable select with optional inline creation, use `CreatableComboboxField` with `placeholder="Buscar o crear..."`. For read-only searchable selects, use `ComboboxField`. Plain `SelectField` only for short fixed lists. All screens start with `PageHeader`. All destructive confirmations use `ConfirmDialog`. File attachments use `AttachmentsPanel` / `FileUploader` inline — never redirect to atlas.files.
>
> If a fix touches the shared runtime host in `apps/desktop` (importmap, shims, externals) or credentialed browser/API CORS behavior in `apps/api`, publish new Docker images for `web` and/or `api`. Dynamic module bundling only avoids rebuilds for module-local code changes.


### Modales (Dialog / Sheet)

Animan entrada y salida por defecto (utilidades `animate-in` / `slide-in-from-*` definidas en `packages/ui/src/tailwind-theme.css`). Enter en un input de texto dispara el botón principal del pie (`data-dialog-footer`); opt-out con `submitOnEnter={false}` o `data-no-enter-submit`.

## Accent-insensitive search everywhere

Every search in Runly ignores case and accents ("telefono" finds "Teléfono"):

- Prisma: the API and worker clients are wrapped by `withAccentInsensitiveSearch` (`apps/api/src/lib/prisma-accent-search.js`), so any read with `{ contains, mode: 'insensitive' }` on a String column (also inside AND/OR/NOT and relation filters) already matches without accents. Keep writing plain `contains` + `mode: 'insensitive'`.
- Raw SQL: compare `atlas_unaccent(column) ILIKE atlas_unaccent($param)`, never a bare `ILIKE`.
- Frontend lists filtered in memory: `matchesSearch(text, query)` / `normalizeSearchText` from `@runly/ui`, never `toLowerCase().includes()`. `ComboboxField`, `CreatableComboboxField` and `FilterMenu` already do this.

## Multi-source list search (`lib/search-tokens.js`)

Reusable backend helper for list searches that must find a record by text in its own columns or in related records (Inventory is the reference: `services/inventory-search-service.js`).

- `tokenizeSearch(term)`: lowercase + accent stripping (mirrors Postgres `atlas_unaccent(lower(x))`), whitespace split, tokens of 2+ chars (a lone 1-char token is kept only when it is the only one), max 8 tokens of 64 chars.
- Semantics: AND across tokens; each token may match ANY source (`dell juan 2024` finds a Dell assigned to Juan bought in 2024). Substring match, case/accent-insensitive.
- `likeAny(columns, pattern)` / `buildTokenIntersectQuery({ tokens, sourcesFor, base })`: builds one `Prisma.sql` query (a CTE per token that UNIONs the ids of every source, intersected against `base`). All user text is a bound parameter, LIKE wildcards are escaped.
- Pattern for another module: write `createXSearch({ prisma })` with `searchIds(companyId, term)` returning ids from `prisma.$queryRaw(buildTokenIntersectQuery(...))`, declare one SELECT-id fragment per source (own columns, comments `entity_comment`, relations `entity_relation`, files, employees...), and make `buildXWhere` accept an optional `searchIds` filter (`id IN`) so it stays synchronous.
- Always fall back to the old simple `contains` on any search error (log a short warning, never fail the list). Add `gin_trgm_ops` indexes on `atlas_unaccent(lower(col))` only if EXPLAIN shows a need.

## Command palette: module-scoped search and `?search=` deep link

The global palette (Ctrl+K, `CommandPalette.jsx`) sends `GET /search?q=&module=<moduleKey>&limit=` where `module` is the active module derived from the route (`/app/m/<moduleKey>/...`); on home the search is global. A scope chip ("Buscar en Inventario") and a "Buscar en todos los módulos" row re-run the search without `module`. The response may carry `fallback`, `groups[].total` / `seeAllTarget`, `items[].matchedIn` and `suggestions` ("Quizá buscabas"); older responses without those fields still work. Pure logic lives in `apps/desktop/src/lib/commandSearch.js` (request building, scope, stale-response reducer) and `useCommandSearch.js` (250 ms debounce + AbortController).

`RunlyTable` accepts an optional `initialSearch` prop (like `initialFilters`) so a list can open with the search box pre-filled. `InventoryScreen` maps `?search=<text>` to it, which is the `seeAllTarget` of the inventory group.

## Global search (`GET /search`, `services/search/`)

Backs the command palette (Ctrl+K) and MirAI's `search_runly`. Request: `GET /search?q=<text>&module=<moduleKey optional>&limit=<per group, default 5 (10 when scoped), max 10>`. `q` shorter than 2 chars returns `{ query, groups: [] }`.

Response: `{ query, scope, scopeLabel, fallback, groups: [{ source, moduleKey, label, total, seeAllTarget, items: [{ id, title, subtitle, icon, source, target, matchedIn? }] }], suggestions: [{ text, source, label, target }] }`.

- Without `module`: every provider the user may use, 5 items per group.
- With a valid `module` (a known provider `moduleKey`): that module's groups first, up to 10 items each. If it finds something the response contains ONLY those groups. If it finds nothing, the other modules are searched (max 5 per group) and `fallback: true`. An unknown `module` is ignored (`scope: null`).
- `suggestions` is only filled when `groups` is empty: close matches by `pg_trgm` (`similarity` / `word_similarity` >= 0.3) over names, serials, asset tags and document numbers (single UNION ALL query, max 5, empty on any failure).
- Each provider runs isolated (`Promise.allSettled` + 2500 ms timeout); a failing or slow provider is simply omitted. Providers are gated by `tenant.isAdmin || permissionSet.has(provider.permission)`.

Provider contract (`services/search/index.js` exports `SEARCH_PROVIDERS`; `services/search-providers.js` re-exports it):

```js
defineProvider({
  source: "purchase_orders",        // unique
  moduleKey: "runly.purchases",     // null only for global sources (help)
  label: "Ordenes de compra", permission: "purchases.order.read", icon: "ClipboardList",
  target: (id) => `/app/m/runly.purchases/purchases/orders/${id}`,   // SPA route of the record
  seeAllTarget: (q) => "/app/m/runly.purchases/purchases/orders",    // list route (inventory reads ?search=)
  search: ({ prisma, companyId, actorId, q, limit }) => tokenSearch(prisma, { ... }), // -> { items, total }
});
```

Rules for a provider: scope every table by `company_id`, exclude logically deleted rows (`enabled = false`, `deleted_at`, archived), respect per-user visibility (owner / member / share) for personal data, never return null titles (`safeTitle`), pass user text only as bound parameters (`tokenSearch` + `lib/search-tokens.js` give token AND, accent/case-insensitive substring). An item may set its own `target` (e.g. a ledger movement opens its account) and `matchedIn` when the hit came from related data. Chat searches only conversations the actor belongs to, never message bodies.

To register a new module: add a provider file in `services/search/`, append it to `SEARCH_PROVIDERS`, add its label to `SEARCH_MODULE_LABELS`, optionally add a fuzzy source to `SUGGESTION_SOURCES` (`suggestions.js`). RME3 custom modules (Runly ORM tables) are not searched yet; the planned extension point is a provider factory that builds `tokenSearch` calls from each installed module's searchable `defineModel` fields.

## runly.inventory: single flow to change custody (resguardo)

- Who holds an item changes only through a Resguardo (`inv_custody`). The item panel's "Asignar" / "Devolver" open `/inventory/custodies?new=1&kind=&employee=&items=` (helpers in `lib/custody-links.js`), which opens the create sheet prefilled. `POST /inventory/items/:id/assign|return` remain for MirAI/integrations only.
- "Completar sin firma": `POST /inventory/custodies/:id/complete` with `allowUnsigned: true` + `unsignedReason` (min 10 chars) needs `inventory.custody.complete_unsigned` (admins implicit). The reason is stored in `inv_custody.unsigned_reason`, written to the audit entry, and shown as a "Completado sin firma" badge; the document keeps blank signature boxes.
- The Asignaciones tab is the read-only "Quién tiene qué" view; `GET /inventory/assignments` includes `custodyItems[].custody { id, folio, status, kind }` per row (rows without it show "Sin resguardo").

## runly.inventory: areas and scoped visibility

Spec `docs/superpowers/specs/2026-10-20-inventory-areas-scoping-design.md`, plan `docs/superpowers/plans/2026-10-20-inventory-areas-phase1.md` (phase 1).

- Items belong to at most one area (`inv_item.area_id`; null = "General"). Areas are nested folders (`inv_area.parent_id`); membership (`inv_area_member`, role `viewer | editor | manager`) covers all descendants and the strongest role wins (`services/inventory-scope.js`).
- Scoping is opt-in per company: `InstanceConfig` key `inventory.areas.enabled:<companyId>` (`GET|PUT /inventory/areas-settings`). Off, or the user is an admin / holds `inventory.scope.all`, means no restriction. Enabling returns `affectedRoles` (roles with `inventory.item.read` but without `inventory.scope.all`) so the UI can warn. `inventory.area.manage` creates/renames/moves/disables areas and edits any member list; an area `manager` edits members of their own areas.
- Every item read/write path takes the scope (`buildInventoryWhere(companyId, filters, scope)`, the route `itemGuard`/`idsInScope`), including dashboard, scan, labels, custody, assignments, import/intake, MirAI, MCP, global search, canvas data sources, comments, files and trash. Out-of-scope items answer 404, never 403. Catalogs (types, brands, locations, conditions, models) stay shared and unscoped. System actors (purchase bridge, legacy import, company deletion, folio backfill, notifications) are intentionally unscoped.
- List filter: `GET /inventory/items?areaId=<uuid>` or `areaId=__none__` for General (combines with the scope as an intersection). `POST /inventory/items/move { itemIds, areaId|null }` moves in bulk.
- Desktop: `/inventory/areas` (`InventoryAreasScreen`, nav entry gated by `inventory.area.manage`: settings switch with a warning `ConfirmDialog`, tree with counts, `AreaDialog`, `AreaMembersSheet` using `UserSearchModal`, disable `ConfirmDialog`). `InventoryScreen` has the "Area" filter (only when areas exist) and the bulk "Mover a area". The item form shows `InventoryAreaField` inside the classification section (required for limited users, preselected when they have one writable area); the item detail shows the area badge. A limited user with no areas sees an `EmptyState`. Client helpers: `lib/area-tree.js`, `hooks/useInventoryAreas.js`, `hooks/useAreaChoices.js`, SDK `runly.inventory.listAreas|createArea|updateArea|deleteArea|listAreaMembers|setAreaMember|removeAreaMember|moveItems|getAreasSettings|setAreasSettings`.
- Phase 2 (`docs/superpowers/plans/2026-10-20-inventory-areas-phase2.md`): a limited user also READS items they created (`created_by_id`) or that are assigned to their employee record (`assigned_to_id`, via `HrEmployee.userProfileId`); writes stay area-based. Company setting `inventory.areas.includeOwn:<companyId>` (default true; `GET|PUT /inventory/areas-settings` return/accept `{ enabled, includeOwn }`). `scope.own`, `scopeWhere` (`{ OR: [areas, createdById, assignedToId] }`), `scopeSql(scope, alias)` for raw SQL and `canViewItem(scope, item)` are the single source; never spread `scopeWhere` next to another `OR` (use `AND: [scopeWhere(scope)]`). "Mios" filter for everyone: `GET /inventory/items?mine=true` (identity resolved server side with `inventoryScope.mineFromContext`, passed as the 4th argument of `buildInventoryWhere`). Items inside an active custody are not added as own, only `assigned_to_id`.
- Phase 3, supplier portal backend (`docs/superpowers/plans/2026-10-20-inventory-supplier-portal-backend.md`): suppliers are GUESTS (`inv_guest`, `inv_guest_invite`, `inv_guest_session`; `inv_area_member.guest_id`, exactly one of `user_id`/`guest_id`, guests only `viewer|editor`), never `UserProfile`, never seats, never in user pickers. Managers invite with `POST /inventory/areas/:id/guests {email, name?, role, contactId?, requireCode?}` (also `GET` the list, `DELETE /inventory/areas/:id/guests/:guestId`, `POST /inventory/guests/:id/resend|revoke`); permission `inventory.area.manage` or area manager. The email carries `/app/p/inventory/<token>`; the token and the optional 8-char code are stored hashed. `POST /public/inventory/guest/session {token, code?}` returns an opaque session token (12 h, sliding via `POST /inventory/guest/session/refresh`, capped by the 14-day invite); it is sent as `Authorization: Guest <token>` and accepted ONLY by `/inventory/guest/*` (mounted before every `mountWithAuth`; user Bearer tokens are rejected there and guest tokens by every user route). Guest API: `me`, `items` (list/detail/create/patch), `items/:id/files` (list/upload/delete own), `items/:id/propose-deregistration`, `catalogs` (there is NO item history route for guests). Reads and writes reuse `createInventoryService` with the guest scope (`inventoryScope.resolveGuest`) and a strict write allowlist plus response allowlist (`services/inventory-guest-items.js`); audit rows carry `metadata.actor = { kind: 'guest', id, name, email }` with `actorId` null. `listMembers` returns guests with `kind: 'guest'`.
- Phase 3 parity (supplier portal = same item form fields and behavior as the main module; plan `docs/superpowers/plans/2026-10-20-inventory-supplier-portal-parity-backend.md`): per-membership capability flags on guest rows of `inv_area_member`, `can_create_models` (also governs creating brands/types/locations/conditions from the item form, i.e. "catalog entries") and `can_import` (Excel import); default false, never effective for a viewer (clearing on demotion), inherited by descendant areas like roles (`scope.caps`, `guestCan(scope, 'createModels'|'import', areaId?)`). Invitations accept `canCreateModels`/`canImport`; `PATCH /inventory/areas/:id/guests/:guestId {role?, canCreateModels?, canImport?}` changes them; `GET .../guests` returns them. `GET /inventory/guest/me` returns `company {name, logoUrl, primaryColor}` (signed logo URL, same in the session exchange), `capabilities {canCreateModels, canImport}` and the flags per area. Guest API additions: `GET /models?search&typeId&brandId`, `POST /models` (capability; main duplicate/company rules, 409 on duplicate), `GET /types`, `POST /brands|/types|/locations|/conditions` (capability; reuses an existing name), `GET /custom-fields?categoryId` (full definitions incl. `required`), `GET /custom-fields/:id/values?search` (suggestions only from visible items), `GET /items/check-identifiers`, and `item-import/template|parse|preview|commit` (capability `import`; `services/inventory-guest-import.js` runs `inventory-item-import-service` in `guest` mode: no price/vendor/invoice/purchase date/admin status columns, bajas refused, `createMissing` only with `canCreateModels`, every row forced into a writable area with import enabled, `areaId` defaults to the only importable area). Item bodies now accept `modelId` (defaults applied via `inventory-model-service`), `folio`, `warrantyExpiry`, `warrantyNotes` besides the earlier fields; price/vendor/invoice/purchase date/acquisition origin/license/admin status/assignment stay `FIELD_NOT_ALLOWED`. Guest item comments are NOT exposed: `EntityComment` requires a user author and its threads hold internal user data.
- Phase 3 alta/baja as proposals (2026-10-20): guests never see item history/activity/admin events (`GET /inventory/guest/items/:id/history` was removed; the path answers 404). Items a guest creates (single create and Excel import commit) start as `adminStatus: 'registration_pending'` ("pendiente de alta"); the team confirms them with the normal `confirm_registration` transition. Guest item responses expose `adminStatus` read-only (`registration_pending | registered | deregistration_proposed | deregistered`); sending it in a body stays `FIELD_NOT_ALLOWED`. `POST /inventory/guest/items/:id/propose-deregistration` `{ reason (DEREGISTRATION_REASONS), comment? (max 500) }` needs the editor role in the item's area (viewer 403 `READ_ONLY`, other area 404), only for `registered` items (else 409 `INVALID_TRANSITION`) and reuses `inventory-admin-service.transition('propose_deregistration')` with a `can` that allows only that transition's permission; actor is the guest (audited as `metadata.actor`, event `actorId` null) and the team notification fires best-effort. Items in `deregistration_proposed` or `deregistered` are read-only for guests (409 `ADMIN_STATUS_LOCKED`; Excel import skips updating them). Guests cannot confirm an alta nor approve/reject/revert a baja through any route.
- Phase 3 UI (supplier portal frontend): public route `/app/p/inventory/:token` (`screens/PublicInventoryPortalScreen.jsx`, inside `PublicShell`, no AppShell/login). `GuestSessionProvider` (`hooks/useInventoryGuest.js`) exchanges the link for a session (asks for the code on `CODE_REQUIRED`), keeps it per token in `sessionStorage` with a memory fallback (`lib/guest-session.js`), refreshes it ahead of expiry and ends it on `SESSION_INVALID`/`INVALID_LINK` with a full-page message. Guests call the API through `lib/guest-api.js` (plain `fetch` with `Authorization: Guest <token>`, not the SDK client). Pages under `components/guest/` are hash-routed inside the portal (`lib/guest-view.js`, `hooks/useGuestPortalView.js`; `#/nuevo`, `#/item/:id`, `#/item/:id/editar`): `GuestInventory` (shell: company logo or initials tile + name + guest + "Salir", optional accent via `lib/guest-theme.js`, which sets only `--brand-primary*` CSS variables and ignores a color without 4.5:1 text contrast / 3:1 against light and dark pages), `GuestListView` (folder nav limited to the guest's areas, `GuestItemFilters`, `GuestItemList` with cards on mobile / `DataTable` on desktop and the numbered `PageFooter`, "Agregar item" primary action, "Importar desde Excel" only with `canImport`), `GuestItemDetailPage` (grouped sections, admin status badge, "Proponer baja" dialog only for editors on `registered` items, locked banner for `deregistration_proposed|deregistered`; no history), `GuestItemFormPage` + `GuestItemFormSections` (full-page RHF + Zod form with the main form's section order: Modelo/tipo/marca, Identificacion, Ubicacion y estado, Garantia, Campos personalizados, Notas, Fotos y archivos; validation on blur, focus on first invalid field, ConfirmDialog before discarding, sticky safe-area action bar, "Guardar y agregar otro", duplicate serial/asset warnings via `check-identifiers`, files staged until the item exists). What a guest may do per status and role is the pure `lib/guest-admin.js`; per-folder capabilities and import destinations are `lib/guest-capabilities.js`. Viewer role shows a read-only banner and hides create/edit. Managers invite from `AreaMembersSheet` tab "Proveedores" (`AreaGuestsPanel`, `GuestInviteDialog` with `ContactPicker` and a code switch, `GuestLinkDialog` shows link, one-time code and mail error); hooks `useInventoryAreaGuests|useInviteInventoryAreaGuest|useResendInventoryGuest|useRevokeInventoryGuest|useRemoveInventoryAreaGuest`, SDK `listAreaGuests|inviteAreaGuest|removeAreaGuest|resendGuestInvite|revokeGuest`. The link is only available right after inviting or resending (the server stores the token hashed), so "Reenviar invitacion" doubles as "copy a fresh link".
- `GET /users/search` (member picker) accepts `ledger.accounts.read` or `inventory.area.manage`; bots are excluded.

- Inventory data adapter (supplier portal reuse, 2026-10-20): the main model selector (`InventoryItemClassification`, with `hideArea`), type/brand pickers (`InventoryCatalogPickers`), `InventoryModelDialog` and the Excel import dialog (`item-import/ImportDialogView`, props `client`, `areaOptions`, `canCreateCatalog`) no longer import their data source; they read `useInventoryData()` (`hooks/inventoryData.js`, contract in `lib/inventory-data-context.js`: `useModelRows|useSaveModel|useTypeRows|useBrandRows|useCreateType|useCreateBrand|useCanCreate(areaId)`). Default = company-user adapter (behavior unchanged); the portal wraps its form in `<InventoryDataProvider value={guestInventoryData}>` (`hooks/useInventoryGuestCatalog.js`), which offers "+ Crear" only when `capabilitiesFor(me, areaId).canCreateModels`. The Excel dialog gets `useGuestImportClient()` (`{call, downloadTemplate, afterImport}`) from the portal and `InventoryItemImportDialog` builds the main one. Not reused: the blueprint-driven `RunlyForm`/`RunlyDetail` (they fetch with Bearer and fixed `/inventory/...` paths); the guest form is built from the same `@runly/ui` primitives, `InventoryCustomFieldsForm` and the same field order/labels. Managers: `GuestInviteDialog` switches (Editor only), capability badges and "Editar permisos" (`GuestPermissionsDialog`, SDK `updateAreaGuest`).
