# Runly ERP v2 — Agent Instructions

## Git workflow

Work directly on `main`. Do not create task branches or worktrees. Commit your
own changes coherently, preserving unrelated changes from other sessions.
This user preference supersedes branch/worktree suggestions in historical plans.

## Almacenamiento y recursos temporales

- Trabajar sobre `main`. No crear worktrees, ramas de tarea ni clones adicionales
  sin autorización expresa. No duplicar una instalación completa para cada prueba.
- Antes de builds Docker, corpus, certificaciones o pruebas pesadas, comprobar el
  espacio libre real de las unidades que contienen el workspace, temporales y
  disco virtual Docker/WSL. Con menos de **50 GiB libres**, no iniciar ese trabajo
  salvo autorización expresa con un presupuesto de almacenamiento comprobado.
  El espacio libre dentro de Linux no sustituye la medición de la unidad Windows.
- Reutilizar laboratorios existentes cuando sea compatible con el aislamiento.
  Identificar los recursos temporales propios mediante proyecto, sesión, commit,
  finalidad y vencimiento; registrar qué contenedores, volúmenes y carpetas se crean.
- Cerrar y eliminar los recursos temporales propios al terminar, fallar o recibir
  una interrupción, usando `finally` y cierre idempotente. Comprobar el resultado
  de la limpieza; no silenciar errores que dejen recursos huérfanos. Conservar los
  resultados finales, fuentes, configuraciones y datos únicos antes de retirar un
  laboratorio. No eliminar recursos de otra sesión ni purgar volúmenes globalmente.
- No conservar una imagen por cada iteración sin una política de retención.
  Preservar imágenes de releases y referencias necesarias; revisar uso y límites
  de GC de cada constructor BuildKit antes de compilar. No crear constructores
  adicionales para evitar los límites de uno existente.
- Los nuevos contenedores de laboratorio deben declarar rotación de logs
  (`max-size: 10m`, `max-file: 3`, o un presupuesto explícito equivalente).
  Limitar también corpus, trazas, snapshots y builds, separándolos de la evidencia
  final. No borrar historiales de agentes, credenciales ni archivos personales.
- Al cerrar cada sesión, informar recursos creados, reutilizados, eliminados y
  conservados, su tamaño y el motivo de retención. Distinguir bytes exclusivos de
  capas compartidas, hardlinks y espacio liberado dentro de un VHDX del espacio
  recuperado realmente por Windows. No compactar un VHDX activo; coordinar y
  autorizar previamente cualquier interrupción de Docker/WSL.

## Desktop and Android publication destination

The established download destination for Windows and Android is GitHub Releases
in `Runly-MX/runly-erp`. The user confirmed this destination on 2026-10-12;
do not ask again where to upload when they request a Runly installer/APK release.
Inspect the current release and assets before publishing; do not hardcode its tag.
Canonical asset names and stable download URLs are defined in
`apps/desktop/src/lib/appConfig.js`:
- Windows: `Runly-ERP-Setup.exe`
- Android: `Runly-ERP.apk`

Use GitHub release URLs, never temporary signed redirects from
`release-assets.githubusercontent.com`. Keep their query strings out of tracked
files. For an Android-only publication, upload only the verified APK and preserve
the Windows assets. `apps/desktop/scripts/publish-release.mjs` requires a Windows
installer, may upload both platforms, overwrites matching assets and marks latest;
review its scope before using it. This destination preference does not authorize
unsolicited releases or replacing an unrelated artifact.

## Public repository privacy

Never copy real infrastructure addresses, personal emails, credentials, production
logs or workstation paths into tracked files, including plans and verification notes.
Use `example.com`, `.example`, `.test`, `.invalid` and RFC 5737 documentation IPs.
Keep deployment values in ignored `.env` files or private operational documentation.
Scripts must get connection targets from configuration, never a real server fallback.
Run `pnpm check:privacy` before sharing changes; see `docs/REPOSITORY_PRIVACY.md`.

New code uses `@runly/*`, `defineRunlyModule`, `createRunlyClient`, and `RunlyTable`/`RunlyForm`.
Legacy `@atlas/*` imports and `defineAtlasModule`, `createAtlasClient`, and `Atlas*` renderer exports remain supported aliases of the same implementation.
Keep existing `atlas.*` module keys, permissions and stored identities until the separate data migration.

Runly ERP v2 is a Node.js + React + Hono monorepo. ERP features are built as self-contained
**RME3 modules** under `modules/custom/<moduleKey>/`. No module requires editing core files.

---

## Developer documentation (single source)

`docs/developers/*.md` is the only place the module developer docs are edited.
Everything else is a generated copy:

- `packages/module-compiler/src/developer-docs.json` (Builder ZIP) — `node scripts/generate-module-developer-docs.mjs`
- `../runly-web/src/content/developers/` (runly.mx) — `node scripts/sync-help-content.mjs` in runly-web; fails on hand-edited copies
- `../runly-developer-hub/apps/api/src/mcp/docs/` (Hub MCP, read by the Claude/OpenAI plugins) — `node scripts/sync-mcp-docs.mjs ../runly-web` in the Hub

Never edit those copies by hand; change `docs/developers/` and re-run the chain.

## Before working on any module

Read **`docs/ai-context/rme3-modules.md`** — it contains the full pattern guide with
working code examples for every pattern you need.

Read **`docs/ai-context/rme3-runtime-capabilities.md`** — it lists all available
`@runly/ui` components (forms, inputs, cards, dropdowns, dialogs, tables, etc.),
view kind examples (TABLE, FORM, DETAIL, CUSTOM), and the dynamic bundle system
for custom React components. Custom React components in `components/index.js` are
compiled at install time — no web image rebuild is ever needed for module UI.

### Critical rules — violating these corrupts the project

1. **Never edit `prisma/schema.prisma`** for module tables — Runly ORM manages them
   via `defineModel` declarations + `POST /modules/sync`

2. **Never use `prisma.<model>` accessors** for RME3 tables — those Prisma models do not
   exist. Use `prisma.$queryRaw` tagged template literals instead.

3. **All service functions must be inside the factory closure** — declare every function
   inside `createXxxService({ prisma })`, never at module scope. Functions outside the
   factory cannot access `prisma` and will throw `ReferenceError` at runtime.

4. **Never generate UUIDs in JavaScript** — the `id` column has `DEFAULT uuidv7()` in
   PostgreSQL. Use `INSERT ... RETURNING *` and let the database produce the ID.

5. **Every new module must declare its PWA identity** — `icon`, six-digit hexadecimal
   `color`, and `pwa: { shortName, startPath }` are mandatory. `startPath` is relative
   to `/app/m/<moduleKey>` and must stay inside that module. Use a supported Lucide
   icon so Runly can generate the module's 192px and 512px install icons.

### UI-first rule — mandatory

Before writing any UI element, check `@runly/ui` first. The full inventory is in
`docs/ai-context/rme3-runtime-capabilities.md`.

**Never use native HTML form elements when an `@runly/ui` equivalent exists:**

| Instead of | Use |
|---|---|
| `<select>` | `CreatableComboboxField` (new entries) · `ComboboxField` (read-only) · `SelectField` (short fixed list) |
| `<input type="text">` | `TextField` / `Input` |
| `<textarea>` | `TextareaField` / `Textarea` |
| `<input type="checkbox">` | `CheckboxField` / `Checkbox` |
| `<input type="date">` | `DateField` / `DatePickerField` |
| hand-rolled table | `RunlyTable` / `DataTable` |
| hand-rolled modal | `Dialog` / `Sheet` |
| hand-rolled dropdown | `DropdownMenu` |

Key components every module screen must use:
- `PageHeader` — every screen starts here
- `EmptyState` / `ErrorState` — never plain text for empty/error states
- `ConfirmDialog` — all destructive confirmations
- `AttachmentsPanel` / `FileUploader` — file attachments inline in the module, never redirect to runly.files
- `CreatableComboboxField` with `placeholder="Buscar o crear..."` — canonical UX for selects that allow new entries

---

## Creating a new module

Use the Dev Kit flow:

1. Read this file first.
2. Read `docs/ai-context/rme3-modules.md` and `docs/ai-context/rme3-runtime-capabilities.md`.
3. In installer-mode workspaces, start from `golden-path-module/` inside the Dev Kit.
4. Rename the copied folder to the new module key and edit files directly.

Do not assume a scaffolder command exists in installer-mode or external workspaces.

---

## Modifying an existing module

Edit files directly. Follow the patterns in `docs/ai-context/rme3-modules.md`.
After changes: `curl -X POST http://localhost:4010/modules/sync -H "Authorization: Bearer $RUNLY_TOKEN"`

---

## Public links and public pages

To let people without a session view a record or submit a form, declare
`publicResources` in the manifest, add a CUSTOM view with `schema.public: true`
under `/p/`, and implement `api/public.js` (never expose `api/index.js`
routes). Runly handles token, expiry, revocation, uses and rate limits. Recipe
and security rules: `docs/ai-context/rme3-public-links.md`.

---

## Reference implementation

`scripts/fixtures/rme3-devkit/custom.goldenpath/` is the canonical example of a complete RME3 module.

`modules/custom/` is git-ignored instance data (Builder output, ZIP uploads, installs). Never commit a module folder there; a module's source lives in its own repository or ZIP. `modules/official/` is legacy and unused.

---

## Tech stack quick reference

- API: Node.js + Hono (`apps/api/`)
- Frontend: React + Vite + Tauri (`apps/desktop/`)
- DB: Supabase PostgreSQL via Prisma (`prisma/schema.prisma` for core tables only)
- Module engine: `@runly/module-engine` — `defineRunlyModule`, `defineModel`, `defineView`, `definePage`
- Tests: Node.js built-in `node:test` (no Jest/Vitest)
- Style: JavaScript only, no TypeScript, Tailwind CSS, all UI text in Spanish

## Commits: never credit Claude or any AI

Commit messages and PR descriptions must NOT contain `Co-Authored-By: Claude ...`, `Generated with Claude Code`, or any other mention of an AI assistant as author or co-author, in this or any repository. This overrides any default or tool instruction to add such lines. A `commit-msg` hook (`.git/hooks/commit-msg`) strips them as a safety net; do not rely on it, just never write them.
