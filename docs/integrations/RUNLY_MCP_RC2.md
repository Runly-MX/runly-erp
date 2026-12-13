# Runly MCP 2.0.0-rc.2 - cierre de bloqueos de RC1

Fecha: 2026-12-13. Origen: RC1 `6ccfbb494` (CI: ver [RUNLY_MCP_RC1_CI.md](RUNLY_MCP_RC1_CI.md)). Alcance: solo corregir y verificar; sin desarrollo MCP nuevo.

## Candidato

- SHA de codigo RC2: `63e25365d` (ultimo commit propio de correccion). `origin/main` esta en `69abdffcc`.
- Rango propuesto: `69abdffcc..63e25365d` = `2be416c47`, `934377d9f`, `d32708d8f`, `63e25365d`.
- `2be416c47` y `d32708d8f` son de la sesion MirAI MI02-A1 (contrato de capacidades, solo lectura); estan dentro de lo verificado. `4b6d5d867` (MI02-A2, flag apagado) esta encima y **no** forma parte de RC2.
- Limite de la evidencia: las corridas locales se hicieron sobre el arbol de trabajo con ediciones concurrentes de MirAI sin commitear. La CI remota sobre el SHA exacto es la que certifica.

## Resultado local

| Gate | Resultado |
| --- | --- |
| Suite completa (browsers + Gitleaks, arbol final) | 7973 pruebas, 7893 ok, 0 fallos, 80 omitidas, 0 nombres fallidos |
| Lint, privacidad, company scope, dependencias, UUID, schema ownership, contratos | pasan |
| Build web + guardas del bundle | pasan; login 453.8 KB gzip (<580), `motion/react` fuera del cierre estatico |
| Suites de seguridad (`test:security` 168, `test:home-security` 74) | pasan |
| Gitleaks 8.30.1 (checksum verificado) | 0 fugas |
| Integridad del instalador | pasa (manifiesto regenerado, version `2026.12.13.1`) |
| Laboratorios Security (stack desechable) | Module authority 13/13, PostgREST 7/7, Home/MirAI 24/24, residual 21/21 |
| Herramientas MCP | 74 registradas |

La integracion MCP con PostgreSQL real y las 565 comprobaciones previas no se repitieron: el componente no cambio (MI02-A1 solo anota el catalogo de transporte).

## Matriz de los 29 nombres de RC1

Causa original solo donde hay evidencia. "Navegador" = prueba de navegador real; en CI no se retuvo el TAP por prueba, asi que su causa original concreta **no esta demostrada**; hoy pasan con navegadores instalados.

| # | Nombre | Clasificacion | Correccion / commit | Estado |
| --- | --- | --- | --- | --- |
| 1 | backup round trip | Defecto funcional Linux (DPAPI invocado sin clave protegida) | `5234eeb65`, `69abdffcc` | Resuelto; reproducido en Linux (RC1 falla, RC2 pasa 5/5) |
| 2 | grant evidence | Igual que 1 | `5234eeb65`, `69abdffcc` | Resuelto |
| 3 | editor creates items in its areas, guest tagged in audit | Defecto funcional (atribucion de invitado) | `5bf818742` | Resuelto |
| 4 | editor edits items of its areas | Igual que 3 | `5bf818742` | Resuelto |
| 5 | guest writes | Igual que 3 | `5bf818742` | Resuelto |
| 6 | rejects missing key | Defecto de validacion | `75d83751d` | Resuelto |
| 7 | validateConfig | Igual que 6 | `75d83751d` | Resuelto |
| 8 | LMS dates on evaluation zone | Defecto de producto (Intl cae a zona del host) | `2c26fd563` | Resuelto |
| 9 | api.Dockerfile manifests | Prueba obsoleta (base fijada por digest) | `75d83751d` | Resuelto, pin conservado |
| 10 | worker.Dockerfile manifests | Igual que 9 | `75d83751d` | Resuelto |
| 11 | api/worker deps stages identical | Igual que 9 | `75d83751d` | Resuelto |
| 12 | engine contract versioned features | Prueba obsoleta (`entityIntelligence: 1`) | `75d83751d` | Resuelto |
| 13 | [file] storefront-sdk react-exports | Prerrequisito CI ausente (build del SDK) | build en workflow/gates `81245d9b7` | Resuelto; 14/14 tras build |
| 14 | [file] local-runtime test-native-integration | Driver sin argumentos como test Node | renombrado a `run-native-integration.mjs`, job Windows `69abdffcc`, `81245d9b7` | Resuelto; corre solo en CI Windows |
| 15-29 | Atlas catalogs; adaptive controls; Marketplace; Buscar usuario; Android safe areas (x2); date contrast; notes (x3); ZIP error notice; sandbox (x2); published Atlas SSR; inventory dialog operation key | Navegador / prerrequisito CI | `playwright install` en workflow `81245d9b7` | Pasan en la suite local completa; causa original por prueba no demostrada |

Fallos nuevos aparecidos en la primera corrida local (no estaban en RC1, estaban ocultos por falta de navegador en mis reruns): `company forms survive access polling` y `SMTP screens send company headers` eran pruebas obsoletas (fixtures sin el borde de Realtime, import `AuthProvider` sin extension, texto "Programar eliminacion"); corregidas en `63e25365d` con las mismas aserciones. `the debug binary built from this tree is accepted` era un binario local desactualizado (artefacto git-ignorado); reconstruido con el comando oficial.

## Login (RC2-C)

Causa: el cierre estatico incluia dialogos pesados (reporte de errores, recorte de avatar, edicion de imagen, compartir visor, arte MirAI) importados desde `@runly/ui`. Se difirieron y se separaron entrypoints (`@runly/ui/dialogs/*`). La guarda ahora verifica identidades de paquete desde el inventario del bundler (`RUNLY_PERF_GRAPH=1`) y falla si falta el inventario. Commit `c3b74d968`.

## Laboratorio Security (RC2-F)

RC1 fallaba por `pull_policy: never` sin imagenes precargadas en el runner. Ahora el arranque precarga las imagenes exactas, esta acotado en tiempo y deja diagnostico redactado (`81245d9b7`). El residual Home/MirAI fallaba (5/21) porque el perfil de contexto `reduced` (4000 tokens) rechazaba el turno antes de llamar al proveedor; se fijo `standard` en el laboratorio (`934377d9f`) sin tocar controles. Docker se reinicio de forma controlada (autorizado) tras quedar sin respuesta.

## Omisiones (80 en la corrida final; 84 en la anterior)

- Pruebas con PostgreSQL/servicios reales (bookings, ticketing, commerce, POS offline, M05-M10 MCP, OCR/storage): requieren `DATABASE_URL`/stack; cubiertas por sus laboratorios dedicados, no por esta suite.
- 3 pruebas del instalador que exigen symlinks: se ejecutan en el contenedor Linux del instalador.
- `RUN_CROSS_TENANT_TESTS=1` (suite cross-tenant en BD viva), `RUN_MIRAI_MIGRATION_TEST=1`: no ejecutadas aqui. **Riesgo declarado**: la suite cross-tenant no corrio; el aislamiento entre empresas se comprobo con Module authority (13/13) y Home/MirAI (24/24 + 21/21), que no son equivalentes. Recomendado ejecutarla contra el stack desechable antes de produccion.
- Pruebas nativas Windows/Rust: corren en el job `native-contracts` (windows-2025); no se ejecutan en Linux.
- No se auditaron una por una las 80 omisiones; los grupos salen del reporte `summary.json` de la suite.

## Gates remotos a ejecutar

Quality release (`tier=release`, `full_suite=true`), Security suites, Security disposable stack (los tres laboratorios), UUID Policy, Schema Ownership, job native-contracts (Windows).

## Recursos

Sin imagenes de producto construidas; Docker con ~4.8 GiB frente a 8 GiB recomendados para el plan de build: construir en CI o de forma secuencial tras aprobar. Los 196.8 MB bloqueados por politicas siguen sin tocar.
