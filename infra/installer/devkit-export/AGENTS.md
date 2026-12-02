# Runly ERP v2 — Agent Instructions

# Política permanente de desarrollo multiagente

Fuente única de las reglas de proceso para todos los agentes (Codex, Claude y
cualquier otro). `CLAUDE.md`, `.github/copilot-instructions.md` y
`codex/00_MASTER_PROMPT.md` solo la referencian; si algún documento contradice
esta sección, prevalece esta sección. Estas reglas sustituyen las sugerencias de
ramas/worktrees/PR de planes históricos.

## 1. Git y repositorios

- Trabajar directamente sobre `main`, en el repositorio principal existente.
- No crear ramas, worktrees ni clones adicionales sin autorización expresa del
  propietario. Si el entorno obliga a usar un worktree, informar antes de empezar.
- No crear PR automáticamente. No hacer `push` sin autorización.
- Inspeccionar Git (`status`, `diff`) antes de comenzar y respetar los cambios de
  otras sesiones.
- Hacer staging solo de archivos propios, por ruta. Nunca `git add .` / `-A` a ciegas.
- No revertir, eliminar ni incluir cambios ajenos. Ningún reset destructivo
  (`reset --hard`, `checkout --`, `clean -fd`, force push).
- No duplicar `node_modules` innecesariamente (tampoco con junctions en worktrees).
- Todo agente debe commitear su propio trabajo en cuanto un bloque esté verificado,
  siempre que sea posible (no dejar cambios propios sin commit al cerrar la tarea).
  Commits coherentes, solo con archivos propios y sin mención de IA (ver el final
  de este archivo). Si no se puede commitear (cambios mezclados con los de otra
  sesión, verificación pendiente), informarlo y listar qué queda sin commit.

## 2. Coordinación entre agentes

- Puede haber varias sesiones simultáneas, pero deben coordinarse. Trabajar en
  `main` no autoriza a modificar archivos concurrentemente.
- Registro ligero de sesiones activas: un archivo por sesión en
  `.git/agent-sessions/<id-sesion>.md` (dentro de `.git`, nunca versionado), con:
  identificador de sesión, objetivo, repositorio, archivos o componentes bajo
  modificación, servicios utilizados, recursos temporales creados y estado.
  Crear al empezar, actualizar al cambiar de alcance, borrar o marcar `cerrada` al terminar.
- Antes de modificar archivos compartidos, leer el registro y verificar que no haya
  otra sesión sobre ellos. Si dos tareas tocan el mismo componente, ejecutarlas en secuencia.
- Solo una sesión a la vez puede ejecutar operaciones pesadas: infraestructura,
  migraciones de una base compartida, builds Docker o suites integrales.
- Durante compactación o mantenimiento de Docker/WSL, ninguna otra sesión inicia
  esos servicios.

## 3. Almacenamiento

Antes de operaciones pesadas, medir el espacio libre de todas las unidades
involucradas (workspace, temporales y la unidad donde Docker/WSL guarda sus
datos). El espacio libre dentro de Linux no sustituye la medición de la unidad Windows.

| Libre en C: | Regla |
|---|---|
| objetivo | 200 GiB |
| < 100 GiB | advertir y reducir operaciones pesadas |
| < 50 GiB | prohibido iniciar builds Docker, instalaciones completas, corpus grandes y laboratorios (salvo autorización expresa con presupuesto de almacenamiento comprobado) |
| < 20 GiB | solo diagnóstico, limpieza segura y cambios ligeros de código o documentación |

- Comprobar que el presupuesto de almacenamiento del trabajo cabe en el espacio libre.
- No crear archivos temporales grandes sin necesidad ni descargar artefactos duplicados.
- No trasladar el problema a otro disco automáticamente.

## 4. Docker y laboratorios

- Reutilizar la infraestructura de desarrollo existente cuando sea seguro. No
  levantar una instancia completa del ERP por cada prueba ni duplicar PostgreSQL,
  Supabase, Storage o servicios auxiliares sin justificación.
- Laboratorio aislado solo cuando una prueba destructiva realmente lo requiera.
- Cada recurso temporal lleva nombre y labels de propietario (proyecto, sesión,
  commit, finalidad, vencimiento). No usar servicios de otra sesión sin coordinación
  ni eliminar recursos compartidos o ajenos.
- Eliminar los contenedores, volúmenes y redes propios al terminar, y también cuando
  la prueba falle o se cancele. Ninguna purga global destructiva.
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


## 5. Estrategia de pruebas

No ejecutar todas las suites del ERP por cambios pequeños. Orden de prioridad:
1. Pruebas unitarias directamente relacionadas.
2. Integración dirigida.
3. Flujos verticales necesarios.
4. Regresión completa en checkpoints relevantes.
5. Certificación integral al preparar una versión.

Usar GitHub Actions cuando sea adecuado y esté autorizado. No omitir gates de
seguridad. Reducir pruebas redundantes no es reducir calidad. Nunca declarar
aprobada una prueba que no se ejecutó.

## 6. Artefactos y evidencias

- Conservar solo evidencias relevantes: no decenas de capturas redundantes ni
  cientos de builds de Studio; no conservar corpus sintéticos regenerables salvo
  necesidad demostrable.
- Eliminar trazas, vídeos, compilaciones y temporales prescindibles.
- Ningún dato empresarial privado en Git.
- Política de retención: evidencia final y única se conserva; todo lo regenerable
  se borra al cerrar la tarea. Nunca eliminar originales ni evidencias únicas necesarias.

## 7. Finalización de cada tarea

Antes de terminar, informar: cambios realizados; commits propios; pruebas
ejecutadas; servicios iniciados; imágenes Docker construidas; volúmenes creados;
recursos temporales eliminados; recursos que permanecen y su justificación; y, si
hubo operaciones pesadas, espacio libre inicial y final. Una tarea con laboratorios
abandonados o temporales innecesarios no está cerrada.

## 8. Control del alcance

- Resolver el objetivo pedido; no abrir fases nuevas ni ampliar el alcance indefinidamente.
- No reconstruir funcionalidades existentes sin justificación ni añadir dependencias
  si las actuales bastan.
- Comunicar bloqueos reales; un bloqueo en una prueba secundaria no detiene el desarrollo.
- Priorizar soluciones concretas, verificables y eficientes.

---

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
