# Runly Home 2.2 — Candidato de liberación (local)

Escrito para: quien revisa y autoriza la publicación. Estado: **publicado técnicamente el 2026-12-06 (ver §13); sin latest, sin despliegues, sin VPS**. Fecha: 2026-12-06. SHA de referencia: el de la última entrada de la sección 9 (`a964470c8` al cerrar U6, más lo que se agregue después).

## 1. Resumen

Home 2.2 añade: lectura de archivos adjuntos al Inicio con reconocimiento temporal (OCR) sin guardarlos en Archivos, espacio de datos universal (Excel, CSV, identificadores, comparaciones, exportación), MirAI V2 (personaje modular, vestidor, sonidos, juego «Saltos») y un Inicio fluido. U6 consolidó: corrigió defectos, validó con un worker real y midió rendimiento. Ninguna función exige IA generativa.

## 2. Qué cambió en U6

| Área | Cambio |
| --- | --- |
| Cancelación | `/home/attachments/inspect` propaga `AbortSignal` hasta los `worker_threads`; el cupo por persona se libera solo cuando el trabajo realmente terminó. Pruebas de aborto y concurrencia. |
| Personaje adaptativo | Tres niveles (micro 16–40, compacto 41–80, completo): trazos más gruesos, sombreros escalados, sin lentes en micro, alas con tinte de marca, borde claro en piezas oscuras sobre tema oscuro. |
| Saltos | Señales de plataforma que no dependen del color (borde, línea discontinua, anillo y flecha en el objetivo), superficies planas mientras corre, degradación controlada, sin repintado en pausa o fin. |
| Sonidos | Servicio único: se suspende con la pestaña oculta y libera el audio al cambiar de identidad (`runly:identity-change`). |
| Accesibilidad | Anillo de foco base para controles sin uno (`styles.css`, especificidad cero), el botón de chat tiene nombre coherente con su etiqueta y la insignia de no leídos no ensucia el nombre. |

## 3. Paquetes compartidos afectados

- `@runly/ui`: `MiraiAvatar` delega en un renderizador registrable (`setMiraiAvatarRenderer`, prop `classic`); `Combobox`/`SelectField` con atributos aria (`c2dee1e09`).
- `@runly/sdk`: dominio `home` (`2c7759d96`).
- Publicación de `@runly-mx/*`: solo la hace el job protegido de GitHub Actions al empujar `main` (`pnpm release:shared`, árbol limpio). **No se ejecutó.** El Hub debe adoptarlos después (`pnpm shared:adopt` en `runly-developer-hub`).

## 4. Migraciones, variables, dependencias

- Migración nueva de esta serie: `20270127000000_content_temp_jobs` (tablas `runly_content.temp_job` y `temp_page`; commit `9289b9a53`). Se aplicó solo en bases desechables. Hay otras migraciones en `main` que son de otras líneas (offline/POS/contenido) y no pertenecen a Home 2.2.
- Variables: ninguna obligatoria nueva. El OCR temporal usa las existentes: `RUNLY_CONTENT_MODE=local` y `RUNLY_CONTENT_WORKER_TOKEN` (≥ 32 caracteres) en API y worker de Content Intelligence. Sin worker, la lectura temporal de imágenes y PDF escaneados queda no disponible y el resto del Inicio funciona.
- Dependencias nuevas de ejecución: ninguna (sin canvas-confetti, Rive, PixiJS, Phaser ni dotLottie). `axe-core` solo se usó en un directorio de trabajo ignorado por git.
- Imágenes que cambian: `api`, `web` y `content-worker` solo si se actualiza con la línea de Content Intelligence (el verificador usó la imagen construida del árbol).

## 5. Seguridad

- Trabajos temporales: dueño + empresa + sesión de trabajo (`X-Work-Session`); otra sesión, otra persona, otra empresa: 404; sin `files.assets.read`: 403; permiso retirado: la siguiente lectura es 403 (el servidor decide). Límites: 3 en curso por persona, 10 por empresa, 10 MB, tipo no soportado 415. Vencimiento 45 min con barrido; el original se borra del Storage al terminar.
- Cierre de sesión: el refresh token se revoca; el access token (JWT sin estado) sigue leyendo hasta caducar. Límite de Supabase, documentado, no corregido.
- Sin proveedor generativo: ni el API ni el worker contactaron groq/openai/openrouter en la prueba real.
- Verificador de contexto (`verify-home-context.mjs`): **no se re-ejecutó en U6** (necesita un usuario temporal en la base compartida; no se tocó).

## 6. Pruebas y evidencias

| Verificación | Resultado |
| --- | --- |
| OCR temporal real (`scripts/verify-home-ocr-real.mjs`, pila desechable, worker real `runly-neural-3`) | **31/31**: JPG, PNG, WebP, HEIC, PDF digital, escaneado y mixto; progreso real; identificadores 2/2 (HEIC: el fixture no contiene los códigos, texto leído); aislamiento; cancelar; vencer; descartar; permisos; límites; sin IA generativa |
| Accesibilidad (`verify-home-a11y-u6.mjs`, axe-core WCAG A/AA, claro y oscuro) | **19/19**: Inicio, vestidor y juego sin violaciones serias; foco visible; reduced motion; diálogos |
| Geometría fluida del Inicio (U1) | 138/138 (Chromium emulado) |
| Espacio de datos (U5) | 20/20 |
| Documentos y OCR de la interfaz (U4c, endpoints simulados) | 18/18 |
| Sonidos Chromium | 12/12 |
| Saltos (`verify-mirai-game-u6.mjs`) | 3 causas de derrota capturadas (error, fondo, plataforma que se rompe), ~700 ms, ciclos abrir/cerrar sin fuga (heap 145,2 → 146,2 MB), bucle detenido al cerrar (`rafWhileClosed` 0) |
| Linux/musl PDF (laboratorio Docker, no imagen de publicación) | Lecturas repetidas sin crecimiento sostenido; ver `docs/ai-context/api-stability-pdf-workers.md` |

### Rendimiento: Inicio 2.2 contra la referencia publicada (mediana de 3, Chromium emulado, misma máquina)

| | Referencia | 2.2 |
| --- | --- | --- |
| Peticiones totales | 550 | 557 |
| Transferencia | 2874 KB | 2818 KB |
| JS | 1776 KB | 1740 KB |
| LCP | 1496 ms | 1780 ms (ruido entre corridas: 1300–1780) |
| CLS | 0,001 | 0,0012 |
| Hasta el Inicio | 5160 ms | 4639 ms |
| Interacción | 163 ms | 134 ms |
| Heap | 28,7 MB | 28 MB |
| WAV, vestidor, arte del juego al arrancar | 0 | 0 |
| Chunks pesados al arrancar | 2 (gráficas) | 2 (gráficas) |

Carga diferida confirmada: vestidor, sonidos y juego no se piden al abrir el Inicio. Las dos gráficas ya estaban en la referencia (no son regresión).

### Fotogramas del juego (Chromium sin cabeza, composición por software)

57,9 fps sin limitación; con CPU 4x: 15,7 fps y el modo `lite` se activa solo; con 6x: 8,5 fps. Son cifras de este entorno, **no** certifican gama baja.

## 7. Clasificación

| Capacidad | Estado |
| --- | --- |
| OCR temporal con worker real, aislamiento, ciclo de vida | **Verificado** (pila desechable) |
| Lectores PDF/Excel/CSV, espacio de datos | **Verificado** (Chromium emulado) |
| Personaje adaptativo, vestidor, colores | **Verificado** visualmente (capturas en `mirai-integration-shots/u6`); colores personalizados extremos: **parcial** |
| Sonidos | **Verificado** en Chromium; WebKit automatizado no tiene Web Audio: **pendiente en Safari físico** |
| Saltos | **Verificado** en lógica y secuencias; fps **parcial** (sin dispositivo) |
| Inicio fluido | **Verificado** geométricamente; **pendiente en teléfonos físicos** |
| Accesibilidad automática y teclado | **Verificado**; lector de pantalla real: **pendiente** |
| Rendimiento global | **Parcialmente verificado** (laboratorio, no dispositivo) |
| Congelamiento del Inicio en WebKit automatizado (recarga) | **Causa identificada: defecto de Playwright WebKit (WinCairo) con service workers**, no de Runly ni de Home 2.2 (ver §13); Safari físico: **pendiente de prueba física** |
| `verify-home-context.mjs` y `/sync/pull` ajeno | `verify-home-context.mjs` **no ejecutado**: exige un segundo usuario en la base compartida y no se crearon usuarios; cubierto por el OCR real (31/31 en servidor) y `verify-home-logout-discard.mjs`. `/sync/pull` no reproducible; no se tocaron otros módulos |
| Android de gama baja | **No certificado** |

## 8. Limitaciones

Solo Chromium emulado y WebKit de Playwright; sin Safari, sin teléfonos, sin lector de pantalla. Cifras de fps de laboratorio. Ajustes de arte V2 para la artista (sombreros pequeños bajo 72 px, alas pálidas sobre fondo claro, dibujo específico de 40 px) siguen en `MIRAI_ART_INTEGRATION_V2.md`.

## 9. Commits de Home 2.2

U1 `2044f199a`; U4a `cefd196d2`; U4b `9289b9a53` (migración); U4c `2c7759d96`; U5 `1cc124d4b`; `f38d9ca18` (estabilidad PDF); `c2dee1e09`; `9656a0b19`; `4c74bab08`; `33fa2e2b5`; U2/U3 `85988e954`; U6: `22bcce880`, `3c89a5049`, `d41631fd7`, `9829893b0`, `8b8c175e0`, `a2accb010`, `a964470c8`. Los commits de offline/POS/recibos del mismo historial son de otras sesiones y no forman parte de este candidato.

## 10. Publicación y actualización (ejecutada hasta imágenes; ver §13)

Los pasos 1 a 4 (sin promover) se ejecutaron el 2026-12-06. Lo que sigue es tuyo: promover, actualizar los VPS y aplicar la migración.

1. Empujado a `main` del ERP (avance rápido, sin PR): `516012a2d`. Paquetes: workflow `Shared packages controlled release` (`workflow_dispatch`, entorno protegido `shared-packages`).
2. Hub: workflow `Shared registry clean install` con el manifiesto publicado, cambios aplicados con commit `chore(toolchain)`.
3. Web: `sync-help-content.mjs` y empuje.
4. Imágenes: `node infra/docker/release-selective.mjs --images=api,web --ref=<sha> --build` y `--push --confirm=<sha12>` (no escribe `latest`).
5. **Tuyo**: `--promote --confirm=516012a2d89a` para mover `-latest`, y en cada VPS `./update-local.sh` (o fijar `RUNLY_API_LOCAL_IMAGE` y `RUNLY_WEB_LOCAL_IMAGE` a las etiquetas `-516012a2d89a`). La migración `20270127000000_content_temp_jobs` se aplica con el flujo normal del API al arrancar. Tras actualizar: `GET /health`; adjuntar una imagen y un PDF escaneado en el Inicio (con worker), verificar texto y descarte; abrir `/vestidor` y `/jugar`.

## 11. Rollback

Volver a las imágenes anteriores: `raulbellosom/runlyerp:api-latest@sha256:a708c3b2c25f443015dd5fa441c242a1cb5635e6984b3ead98ebc717f5b1d011` y `web-latest@sha256:c9b0325f557ed543838a3fe83df87fd2ea72129dd9662ee30a3010d29c6ed43d` (los digests vigentes antes de este release) en `RUNLY_API_LOCAL_IMAGE` / `RUNLY_WEB_LOCAL_IMAGE`, y `./update-local.sh`. Sin promover `latest`, basta no cambiar nada. La migración solo añade tablas temporales propias: pueden quedar sin uso sin afectar nada. Por persona, «Inicio clásico» sigue disponible. Sin worker de contenido la función de OCR temporal se degrada sola.

## 12. Pruebas físicas pendientes

Teléfono de gama media (arranque, fps del juego, gestos), Safari de escritorio y iOS (sonidos, recarga del Inicio), VoiceOver/TalkBack/NVDA, Android de gama baja, impresión y colores de marca extremos en pantallas reales.

## 13. Cierre y publicación técnica (2026-12-06)

### WebKit: causa

El congelamiento al recargar en Playwright WebKit **no es un defecto de Runly ni de Home 2.2**:

- Se reproduce igual con el Inicio publicado (Home 2.1): mismas recargas, mismo bloqueo en la 2.ª o 3.ª.
- Con `serviceWorkers: 'block'` el Inicio recarga 5 de 5 veces limpio, en la 2.1 y en la 2.2.
- Una página mínima que solo registra un service worker y llama `getRegistration`, `pushManager` y `ready` (sin código de Runly) también se congela en la 2.ª recarga (`scripts/verify-webkit-sw-reload-defect.mjs`). Sin esas llamadas, 15 recargas limpias.
- Quitar el `respondWith` del service worker o su manejador `fetch` no lo evita; ocultar animaciones, `backdrop-filter` y websockets no era necesario. VisualViewport, ResizeObserver, máscaras, MirAI y alturas dinámicas no intervienen.
- Con service workers bloqueados: navegar a Archivos, volver y recargar, 4 ciclos en 390x844, 820x1180 y 1280x800: 12/12.

No se desactivó ningún efecto ni función. Safari real no está probado: **pendiente de prueba física** (recargar el Inicio varias veces en iPhone y Mac).

### Seguridad de sesión

- El access token de Supabase es un JWT sin estado y sigue siendo válido hasta caducar tras el cierre de sesión; es la política general de Runly y se documenta como asunto independiente (no se rediseñó la autenticación).
- Hallazgo concreto de Home 2.2 y corrección: el cierre de sesión no descartaba los trabajos temporales y el identificador de sesión de trabajo sobrevivía en la pestaña. Ahora `logout` descarta todo lo de la sesión de trabajo con el token aún válido, antes de `signOut`, y genera un identificador nuevo (`AuthProvider.jsx`, `workSession.js`). Verificado: `verify-home-logout-discard.mjs` 3/3 y OCR real 32/32 (tras el descarte, el token anterior recibe 404 y no queda original en Storage).
- Datasets y exportaciones de la Hoja de datos se calculan en el navegador y no tienen recurso de servidor; adjuntos temporales y OCR quedan cubiertos por lo anterior; cancelaciones y referencias, por las pruebas de aislamiento ya existentes.
- `verify-home-context.mjs` no se ejecutó (necesita un usuario adicional en la base compartida y no se crearon usuarios).

### Migración `20270127000000_content_temp_jobs`

- El prefijo 2027 es la secuencia del repositorio (vecinas `20270126`, `20270128` a `20270131`), intencional y sin colisión; `migrate deploy` aplica lo pendiente por nombre, sin importar la fecha del reloj. Ya está en `origin/main`: no se renombra.
- Instalación nueva: verificada en cada pila desechable (todas las migraciones, API y worker reales). Actualización: solo `CREATE TABLE`/`CREATE INDEX`/RLS/`REVOKE`; no toca objetos existentes. No es idempotente a mano (Prisma la registra una vez), lo normal en este repositorio.
- Permisos: RLS activa y `REVOKE ALL FROM PUBLIC`; la API opera con su rol. Índices de reclamo, propietario y vencimiento. Limpieza: barrido en cada alta; originales borrados al terminar.
- Compatibilidad API y worker: el worker publicado (`48d80bbe3`) tiene el mismo código que el verificado (sin cambios de `apps/content-worker` desde entonces). No se aplicó a ninguna base compartida ni VPS.
- Rollback: `DROP TABLE runly_content.temp_page, runly_content.temp_job;` (nada más depende de ellas) y volver a la imagen anterior.

### Estado del repositorio

`origin/main` ya contenía toda la serie Home 2.2 (empujada antes). Esta sesión empujó solo `516012a2d`: construida sobre `origin/main` con únicamente mis cambios (cierre de sesión, instantánea del devkit del instalador, una línea de lint del diseño de recibos y el verificador de WebKit). Los tres commits locales F02-E de POS (`f3cead9a7`, `99bbff2d2`, `4dac80dbc`) y los archivos sin confirmar de POS/SDK de otra sesión **no se publicaron**. El `main` local queda con un commit equivalente a `516012a2d` (`8778ee9a5`); al empujar esa sesión, Git descartará el duplicado por parche idéntico con `git pull --rebase`.

CI en `516012a2d`: Quality Gates, Security Gates, UUID Policy y Supabase Schema Ownership Policy, todos en verde (los dos primeros llevaban fallando por la instantánea del devkit —`setMiraiAvatarRenderer` y otras exportaciones nuevas de `@runly/ui`— y por una línea de lint de POS).

### Paquetes compartidos

Run 47681764563 (`Shared packages controlled release`, `publish=true`): prepare y publish en verde. Publicados los 8 paquetes en `npm.pkg.github.com` con versión `0.1.0-source.516012a2d89a5a6a8de846ea483cb142955ec533`: `@runly-mx/core`, `module-engine`, `module-compiler`, `ui`, `sdk`, `preview-runtime`, `studio-interchange`, `website-blocks`. Incluyen los cambios de `@runly/ui` (`setMiraiAvatarRenderer`, aria del selector) y del dominio `home` del SDK.

### Developer Hub y Runly Web

- Web: `865b54c` (`docs(developers)`: documentación de `homeSearch.pages`; el resto de la sincronización generada se descartó por no ser de Home 2.2). Empujado.
- Hub: `shared-packages-clean.yml` con el manifiesto publicado (run 47682081561, verde) → commits `chore(toolchain): adopt published shared packages 516012a2d` y `docs(mcp)` (`e3f286c`), empujados. Verificación del Hub sobre `e3f286c`: `Shared registry clean install` (47684039696) y `Hub tests with registry toolchain` (47684035388), ambos en verde. Tras desplegar el Hub, reconectar el conector MCP de Claude/OpenAI para que relea el esquema.

### Imágenes (construidas desde `git archive` del SHA exacto; linux/amd64, una plataforma)

| Imagen | Etiqueta inmutable | Digest |
| --- | --- | --- |
| API | `raulbellosom/runlyerp:api-516012a2d89a` | `sha256:bc2d118b39104d7f844e93dd1fdd60baec242411f641de76cc3582a2f472e185` |
| Web | `raulbellosom/runlyerp:web-516012a2d89a` | `sha256:96ed52e64c887528198bb96874a6e92d752b5aa463eb4a5635bbd4ca4e8aacde` |

Registro local: `.artifacts/releases/516012a2d89a.json`. Sin `latest` promovido. **No** se reconstruyen: worker de contenido (sin cambios de código desde la imagen publicada `48d80bbe3`, verificada con el mismo fuente), worker de notificaciones (sin cambios de Home 2.2), transcriber, DWG y backup. **Instalador**: el único cambio es la instantánea del devkit (`infra/installer/devkit-export`), que viaja en la próxima versión del instalador; no requiere imagen.

Variables nuevas: ninguna obligatoria (el OCR temporal usa `RUNLY_CONTENT_MODE` y `RUNLY_CONTENT_WORKER_TOKEN` ya existentes).
