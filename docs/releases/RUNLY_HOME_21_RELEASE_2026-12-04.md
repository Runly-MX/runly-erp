# Runly Home 2.1: informe de publicacion

Fecha: 2026-12-04. Clasificacion: **PUBLICADO** (codigo, paquetes compartidos, adopcion del Hub, documentacion en repositorios). **No se desplego nada**, no se actualizo ninguna instancia y esta sesion no promovio `latest`. Detalle funcional y evidencia: `docs/audits/RUNLY_HOME_21_RESULTS.md`.

## 1. SHA y commits

- SHA de Home 2.1: `95fd6c604664bfe3ec0d0d2f18dbdb8e8930c8ad`, publicado como avance rapido de `d497efe11`, sin force y sin reescribir historia.
- Se construyo en una copia limpia: `origin/main` mas solo los 12 commits de Home 2.1, aplicados en orden con `cherry-pick` (Q0, Q1, Q2, Q3, documento Q1-Q3, Q3.1, Q4, `homeQueries`, Q5, RC, campos de credencial y cierre del RC). Los SHA locales originales van del `4def96536` al `d11859feb`.
- Excluidos por esta sesion por no estar autorizados: Content Intelligence (`77cb55bca`, `7c95b336b`, `3d97a70b5`, `34e877034`, `3f3e2c5d0`, `969ed828c`, `1587d9a3e`) e instalador (`01a24295a`), ademas de los cambios sin commit de otra sesion en Dockerfiles, `package.json` y `pnpm-lock.yaml`.
- El arbol publicado difiere del `main` local de ese momento solo en los archivos de esos commits excluidos.

### Cambio posterior de otra sesion

Despues de este push, la sesion `codex-ocr-security` publico `origin/main` en `110faef05`, que fusiona su `main` local. Ese `main` contenia los commits excluidos arriba y su propio `8bcccff2f`; despues publico tambien `e53459eaf`. Segun su registro, tenia autorizacion condicional para hacer push a `main` y publicar las imagenes necesarias. Esta sesion no publico esos commits.

Desde ese momento, `origin/main` contiene ademas:

- Content Intelligence neural, con **2 migraciones aditivas**: `20270123000000_content_neural_results`, que agrega `codes` a `runly_content.page` y modifica `job`, y `20270124000000_content_neural_upgrade_queue`, que crea `runly_content.candidate_page` con RLS.
- Una variable nueva en los ejemplos del instalador: `RUNLY_CONTENT_OCR_BACKEND=onnx`. Solo la usa el worker de contenido.
- El endurecimiento de imagenes de `8bcccff2f`: el API y el worker arrancan con Node sin pnpm, y el instalador ejecuta las migraciones con `node /app/node_modules/prisma/build/index.js` (version del instalador `2026.12.03.2`).

Los archivos de Home 2.1 son identicos byte a byte entre `95fd6c604` y `8bcccff2f`.

## 2. Verificacion del SHA

Copia limpia (instalacion congelada):

- `pnpm lint`: 0 errores. `pnpm check:privacy`: 0 hallazgos en 8571 archivos.
- Engine y compilador: 358 pasan, 0 fallan, 11 omitidas (integracion con PostgreSQL sin URL de prueba).
- Pruebas de Home, busqueda, SDK y escritorio: 93 pasan.
- Las 3 suites de `home-query` no cargan el cliente de Prisma en Windows dentro de la copia limpia (instalada con `--ignore-scripts`). Se ejecutaron en el repositorio principal, donde esos archivos son identicos: 22 de 22.
- `build:web`: correcto.

GitHub Actions sobre `95fd6c604`: Quality Gates, Security Gates, UUID Policy y Supabase Schema Ownership Policy en verde.

La evidencia funcional del cierre sigue vigente y no se repitio: navegador 23/23; regresiones 16/16, 5/5, 17/17 y 27/27; cero llamadas generativas en consultas convencionales.

## 3. Paquetes compartidos (workflow oficial `shared-packages.yml`)

- Solo preparacion: run 47276129960, correcto.
- Publicacion: run 47276320185 (`prepare` y `publish` correctos), https://github.com/Runly-MX/runly-erp/actions/runs/47276320185. Manifiesto `schemaVersion 3`, `dirty: false`, revision `95fd6c604664bfe3ec0d0d2f18dbdb8e8930c8ad`. Los digests completos estan en el artefacto `published-shared-package-manifest`.
- Los ocho paquetes se publicaron como `@runly-mx/<nombre>@0.1.0-source.95fd6c604664bfe3ec0d0d2f18dbdb8e8930c8ad`:

| Paquete | sha256 (16 hex) |
| --- | --- |
| core | e194ab16c1b7fd57 |
| module-engine | 105ae9fd14a8bf50 |
| module-compiler | 50c063981ed30074 |
| ui | aae5eca8a1c9934f |
| sdk | 35408e8da9ef3795 |
| preview-runtime | 732d0ff5e0f5aef2 |
| studio-interchange | ed910910e9b0c0b2 |
| website-blocks | 6ad3ac3832e266f5 |

- Se comprobo en el tarball publicado de `module-engine` que `RME3_FEATURES` incluye `homeSearch: 1`, `homeWidgetPulse: 1` y `homeQueries: 1`; `module-compiler` incluye la validacion `HOME_QUERIES_INVALID`. Es una sola version, sin una intermedia de Home 2.0.
- `@runly/validators` no forma parte del conjunto compartido.
- La exclusion de campos con nombre de credencial se aplica en el API del ERP; no es parte de los paquetes.
- Los modulos anteriores no cambian: el bloque es opcional.

## 4. Developer Hub

- La adopcion se hizo con el workflow oficial del Hub, `shared-packages-clean.yml` (run 47276675686, correcto): `pnpm shared:adopt --manifest` con el manifiesto publicado, la instalacion congelada contra el registro con el token nativo de Actions, la compatibilidad generada contra el ERP en `95fd6c604`, y las pruebas de shared-packages, shared-registry y toolchain-compat.
- No se uso ningun token local ni paquetes copiados. El 401 local sigue: el token de `gh` no tiene `read:packages`. El workflow lo evita sin saltarse ningun control.
- Commits en `runly-developer-hub` `main`: `17c835b` (adopcion) y `b52a4f2` (documentacion MCP).
- Suite completa del Hub contra el registro (`hub-tests-registry.yml`, run 47277004482, sobre `b52a4f2`): 863 pruebas, 858 pasan, 0 fallan, 5 omitidas. Incluye `tests/mcp-documentation.test.js`.
- En local, esa prueba falla con `TOOLCHAIN_PACKAGE_VERSION_MISMATCH` porque los paquetes instalados son anteriores. Es esperado y no se uso como evidencia.
- **El Hub no esta desplegado.** Hasta que se actualice, el Hub en produccion sigue rechazando `homeQueries`.

## 5. Runly Web y MCP

- `runly-web` `c860169`: `node scripts/sync-help-content.mjs` desde el arbol publicado. El unico cambio real es la seccion «Responder consultas en Inicio (`homeQueries`)» de `servicios-y-eventos.md`; la ayuda por modulo no cambio. No se desplego runly.mx.
- MCP: `node scripts/sync-mcp-docs.mjs ../runly-web` (25 documentos), en el commit del Hub `b52a4f2`.
- No cambian herramientas ni esquemas del MCP, solo el contenido de un documento. No hace falta reconectar el plugin Runly Developer en ChatGPT o Claude. Si un cliente muestra el documento anterior, basta con reconectar.
- Orden para anunciar la funcion: primero el Hub (sus documentos MCP viajan con el), despues runly.mx.

## 6. Imagenes

**Esta sesion no construyo imagenes.** El plan selectivo (`release-selective.mjs --images=api,web --ref=95fd6c604...`) quedo listo: incluia api, web y worker, porque el worker importa `module-engine` y `module-compiler` y procesa subidas de modulos. La construccion se detuvo por tres razones:

1. `origin/main` y `latest` ya contienen Home 2.1, identico.
2. Una imagen solo de Home sobre `95fd6c604` no tendria el endurecimiento de `8bcccff2f` y no se probo con el instalador actual, que ahora ejecuta migraciones y seed con `node` directamente dentro de la imagen.
3. La otra sesion tenia reservada la cola de builds Docker.

Si aun quieres imagenes solo de Home, se construyen desde la copia limpia con `node infra/docker/release-selective.mjs --images=api,web,worker --ref=95fd6c604664bfe3ec0d0d2f18dbdb8e8930c8ad --build`, despues `--push --confirm=95fd6c604664`. Antes hay que probarlas con el instalador actual.

Imagenes publicadas por la sesion `codex-ocr-security`, que contienen Home 2.1. Todas son `linux/amd64`. `latest` apunta al mismo manifiesto `amd64` que la etiqueta inmutable:

| Imagen | Etiqueta inmutable | Indice | Manifiesto amd64 | Anterior (rollback, `*-before-ocr-sec-8bcccff2f`) |
| --- | --- | --- | --- | --- |
| api | `api-ocr-sec-8bcccff2f` | `sha256:53b2006fcb94dad50db3d4e97ac0863bd3c13b85d96b136472c3f020d5382ce2` | `sha256:a49d1506d0292ee761030c26a5af1258ecb16655513d0773c9882686b92dc7b5` | `sha256:ddc0bec880dd9e010aa14f54f697b68a3689b75eb0929bba19d417f98f039fcc` |
| web | `web-ocr-sec-8bcccff2f` | `sha256:9b305857f91d91a3891174559c000ff19d38b045064e38733a2f986e7e37bc45` | `sha256:68c639d627c73417b93e0c42fd2b77b24d50b17669643acecfe5d4d7d2ef8b34` | `sha256:ac1b9350a7239dcfcb740108de1f4ad93d5102870028db91ea21c73d0412e683` |
| worker | `worker-ocr-sec-8bcccff2f` | `sha256:46dbca07fd0e07a2b59be7fc3f4284c633c576f001a5b96ffe300b7bb4b18f7b` | `sha256:61938b5f80f7bdd945a3c7f4ace31b51becfb34f7054bfe6df744aa9838064b3` | `sha256:823013e45f593e43b4c3b5ff78fc3fb26f6291450227bd21c6373e964475d46c` |
| content-worker | `content-worker-ocr-sec-8bcccff2f` | `sha256:f2430c12d291120c0d38a30ca1c2483ceaa2134cac903cb591af4323b318eaae` | `sha256:521f76eced9a2da3669470ebd367c1a16b45112ba332fc5077d132a159720b28` | `sha256:c30d236af991510ba916b7b03ed23d4090e30443b526887b26b936fb5f6316d9` |

Esta sesion no ejecuto ni verifico esas imagenes. Su verificacion (arranque, escaneos, worker real) consta en el registro de la otra sesion. Que contienen Home 2.1 se deduce de su commit de origen (`8bcccff2f` desciende de `d11859feb`, con archivos de Home identicos), no de inspeccionar las imagenes.

## 7. Compatibilidad ERP y Hub

| Caso | Estado |
| --- | --- |
| A. Consultas de modulos oficiales en el ERP | Lista al actualizar el ERP; no depende del Hub |
| B. El ERP ejecuta `homeQueries` de modulos ya instalados | Lista al actualizar el ERP; un modulo sin el bloque no cambia |
| C. Autoria, validacion y publicacion de modulos con `homeQueries` en el Hub | Certificada en la CI del Hub (adopcion y suite completa); disponible en produccion solo despues de desplegar el Hub |

El ERP se puede actualizar antes que el Hub. Las capacidades actuales del Hub no cambian, y hasta su despliegue el Hub en produccion rechaza `homeQueries` como hasta ahora.

## 8. Actualizacion manual (la haces tu)

ERP, en cada instancia. Antes, el respaldo habitual de la instancia. Con `latest` ya promovido, el procedimiento normal instala Home 2.1 y lo publicado por la otra sesion, incluidas sus 2 migraciones:

```bash
cd <directorio del instalador de la instancia>
./update-local.sh
```

Para fijar exactamente estas imagenes en lugar de seguir `latest`, en el `.env.local` de la instancia:

```bash
RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:a49d1506d0292ee761030c26a5af1258ecb16655513d0773c9882686b92dc7b5
RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:61938b5f80f7bdd945a3c7f4ace31b51becfb34f7054bfe6df744aa9838064b3
RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:68c639d627c73417b93e0c42fd2b77b24d50b17669643acecfe5d4d7d2ef8b34
```

En una instalacion externa se usan `RUNLY_API_IMAGE`, `RUNLY_WORKER_IMAGE` y `RUNLY_WEB_EXTERNAL_IMAGE`, con `./update-external.sh`. Si la instancia usa el worker de contenido: `RUNLY_CONTENT_WORKER_IMAGE=raulbellosom/runlyerp@sha256:521f76eced9a2da3669470ebd367c1a16b45112ba332fc5077d132a159720b28`.

Despues: `curl -fsS http://localhost:4010/health` (o la URL publica del API), `docker compose ps`, entrar con un usuario con permisos, una consulta de Inventario y una de Flota en Inicio, y revisar la consola.

Developer Hub (despues del ERP o en paralelo):

```bash
cd /opt/runly-developer-hub && git pull && sudo pnpm prod:update
```

La revision debe ser `b52a4f2` o posterior. Antes conviene anotar `sudo pnpm prod:status`. El servidor necesita su credencial de lectura del registro, ya configurada.

runly.mx: despliega `runly-web` en `c860169` o posterior con su procedimiento habitual, despues del Hub.

## 9. Rollback

- ERP: fija en el `.env.local` las variables de la seccion 8 con los digests de la columna «Anterior» y recrea los servicios. Las 2 migraciones de Content Intelligence son aditivas y no se deshacen. El API anterior no las usa.
- Etiquetas `latest` (solo si hay que revertir la promocion para todas las instancias): `docker buildx imagetools create -t raulbellosom/runlyerp:<api|web|worker|content-worker>-latest raulbellosom/runlyerp@<digest anterior>`.
- Hub: `sudo pnpm prod:rollback`, o volver a la adopcion anterior `88588b4` (`fd0ef263a`).
- Los paquetes son inmutables: no hay nada que retirar.

## 10. Pruebas pendientes (tuyas, no aprobadas)

- MirAI con Groq real: en Inicio escribe «cuántos vehículos zzzqx», pulsa «Preguntar a MirAI» una vez y confirma la respuesta. Las consultas normales no deben llamar a MirAI.
- Desinstalacion real de un modulo del Constructor con `homeQueries`: desinstalalo y comprueba que en menos de un minuto su fuente desaparece de Inicio y su consulta responde que no hay acceso. Despues reinstalalo.
- Fotografia, Archivos, OCR e Inventario: seccion 14 del RC. Requiere el worker de contenido activo.
- Telefono fisico y accesibilidad: consulta, grafica, adjuntar y quitar, tema claro y oscuro, movimiento reducido del sistema.

## 11. Clasificacion por capacidad

| Capacidad | Estado |
| --- | --- |
| Motor determinista, consultas de Inventario, Flota, Compras, Tareas, Calendario y Archivos | Publicado en codigo e imagenes; verificado en local |
| Resultados, graficas, tablas, filtros, continuaciones, informes, exportaciones, nota | Publicado; verificado en local |
| Adjuntos (PDF, hojas, texto; escritorio y movil emulado) | Publicado; verificado en local; telefono fisico pendiente |
| Invalidacion por sesion, usuario, empresa y permiso | Publicado; verificado en local |
| Paso a MirAI sin llamadas en consultas convencionales | Publicado; verificado con proveedor determinista; Groq real pendiente |
| `homeQueries` en el ERP | Publicado; verificado en local; desinstalacion real pendiente |
| `homeQueries` en paquetes compartidos | Publicado (`0.1.0-source.95fd6c604...`) |
| `homeQueries` en el Developer Hub | Adoptado y certificado en CI; pendiente de despliegue |
| Documentacion (runly-web, MCP) | En repositorios; pendiente de despliegue |
| OCR de foto a Inventario | Bloqueado en este entorno; pendiente en tu instancia |
| Imagenes solo de Home 2.1 | No construidas (seccion 6) |
