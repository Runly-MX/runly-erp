# Runly Home 2.0 — Release candidate (local)

Fecha: 2026-12-03. Estado: **cierre H7.1 hecho en local**. Nada se ha publicado, empujado ni desplegado; la publicación de paquetes queda detenida por los bloqueos del §12.

## 1. Resumen ejecutivo

El nuevo Inicio de Runly es la pantalla predeterminada (`homeLayout: "workspace"`) de la aplicación: un compositor único («Busca o ve a cualquier parte») que sirve de buscador, lanzador de comandos y entrada a MirAI; vistas Inicio, Mi espacio y Aplicaciones; una pila de tarjetas «Lo importante ahora» (Pulse); y un diseño de cristal («Runly Fluid») con movimiento reducido y temas claro/oscuro. Todo lo convencional (búsqueda, comandos, menciones, Pulse, OCR) funciona sin inteligencia artificial y con cero llamadas a Groq. MirAI solo se activa por una acción explícita.

Los módulos oficiales y los del Constructor pueden aportar frases, comandos `/` y tarjetas de Pulse mediante un contrato declarativo y cerrado, sin cambiar el buscador central ni recompilar la aplicación.

**Clasificación: APTO CON CONDICIONES** para pruebas internas controladas (§12). **No apto para publicación general** hasta cerrar las pruebas físicas y el OCR real.

## 2. Arquitectura final

```
HomeComposer / Ctrl+K ──► useCommandEngine ──► buildUniversal (lib/universal)
                                   │                 ├─ intents.js        14 intenciones cerradas
                                   │                 ├─ commands.js       "/" y "@"
                                   │                 └─ moduleContributions.js   manifest.homeSearch (H6)
                                   └─► GET /search (proveedores por fuente, ACL y empresa en el servidor)
Home ─► HomePulse ─► lib/pulse.js  ◄─ cachés compartidas (campana, Agenda, Mis tareas, aprobaciones)
                              └─ tarjetas de módulos (homeWidgets[].pulse, endpoint y permiso existentes)
Home ─► HomeMiraiConversation ─► MiraiSidebarThread ─► MiraiRichBody ─► MarkdownViewer (untrusted)
```

Piezas compartidas, no duplicadas: un motor para Home y Ctrl+K; un hilo de MirAI para el Home y el panel lateral; un renderizador de respuestas para los tres lugares donde se pinta MirAI.

## 3. Funcionalidades

- Compositor con modos: frases, `/comandos`, `@menciones` (módulo, personas, `@MirAI`), borradores («Crear nota/tarea»), búsqueda contextual agrupada (registros, personas, archivos, OCR cuando está activo).
- Inicio: saludo, accesos, Pulse, recientes y favoritos; Mi espacio (tablero de widgets); Aplicaciones (catálogo). Dock flotante y selector de vistas en teléfono.
- MirAI en el compositor: conversación integrada, detener con cancelación real hasta el proveedor, abrir en el panel, propuestas con confirmación existente.
- Respuestas de MirAI con tablas (desplazables), encabezados, listas, código y chips de registro, sin HTML del modelo.
- Pulse: hasta 5 tarjetas con reglas explicables, descarte por sesión, sin IA.
- Extensibilidad RME3: `homeSearch` y `homeWidgets[].pulse`.
- Inicio clásico conservado (preferencia en el menú del Home).

## 4. Contratos

| Contrato | Dónde | Versión |
| --- | --- | --- |
| `manifest.homeSearch` | `packages/module-engine/src/manifest-home-search.js`; docs en `docs/developers/servicios-y-eventos.md` | v1, aditivo, opcional |
| `homeWidgets[].pulse` | `manifest-integrations.js` | v1, solo `count` |
| `ModuleDefinition.homeSearch` / `homeWidgets[].pulse` | `packages/module-compiler` | idem |
| Respuestas estructuradas de MirAI | diseño en H5.1 §5 | **no implementado** |

## 5. Compatibilidad

- Los commits del Home (H1 a H7) no tocan `prisma/`: sin migraciones ni cambios de esquema. Las migraciones recientes del repositorio pertenecen a otras líneas de trabajo.
- Módulos existentes: sin cambios. Un módulo sin los bloques nuevos se comporta igual.
- Un cliente antiguo ignora los bloques nuevos; un servidor antiguo no los valida (el cliente los vuelve a validar al ejecutar).
- `@runly/module-engine` y `@runly/module-compiler` necesitan nueva versión para validar los bloques en el Hub (§9).
- Navegadores: se probó Chromium. Safari/iOS (cristal, `backdrop-filter`, safe areas) **no** se probó.

## 6. Configuración

- Sin variables nuevas. `GROQ_API_KEY` sigue siendo opcional: sin ella el botón de MirAI del compositor no aparece y todo lo demás funciona.
- OCR: depende de la configuración de Content Intelligence (desactivado por defecto en esta instancia local).
- Preferencia de Home clásico: en el menú de preferencias del Home, por persona.

## 7. Rendimiento

Medición final (H7.1, API local contra la BD remota de desarrollo: la latencia por consulta es de desarrollo y no representa producción). Escritorio: LCP 4.8-4.96 s, TBT 1-6 ms, CLS 0, 29 llamadas a la API, 1696 KB de JS. Perfil medio: LCP 24.7-25.2 s, TBT 831-1085 ms. Sin regresión material frente a H5 (4992 ms / 5 ms / 29 llamadas; 25052 ms / 962 ms). Cero peticiones a IA en el flujo convencional. El LCP del perfil medio lo fija el arranque general de Runly, no el Home.

## 8. Seguridad

- ACL, empresa y permisos siguen en el servidor (`GET /search`, `home-widgets`, navegación autorizada del manifiesto). El cliente nunca construye rutas a partir de texto escrito ni del modelo.
- Respuestas de MirAI: sin HTML, sin imágenes remotas, sin `javascript:`, enlaces externos con `noopener nofollow`, ningún enlace es una acción; los registros se abren con los chips existentes.
- Contrato de módulos: cerrado, con límites, nombres reservados (MirAI y sistema) y revalidación en ejecución; los campos de nombre sensible no se buscan.
- Cero llamadas a Groq en el flujo convencional (instrumentado en las suites del navegador).
- No auditado en H7: revisión de seguridad independiente, ni un módulo malicioso instalado por el flujo real del Hub.

## 9. Accesibilidad

Hecho (fases anteriores): combobox ARIA, foco y teclado, `aria-live` en Pulse, `prefers-reduced-motion`. **Pendiente:** VoiceOver, TalkBack, contraste medido con herramienta y navegación por teclado completa de las tablas de MirAI (el contenedor desplazable no se verificó como enfocable).

## 10. Matriz de pruebas

Ejecutadas en H7.1 en una empresa de pruebas (sesiones regeneradas y suites en serie, sin saltarse la autenticación ni guardar estado de sesión en el repositorio):

- Suites del navegador (Inicio, intenciones, Pulse, validación, contexto, cambio de empresa, cierre de sesión): 17/17, 35/35, 13/13 y 16/18. Los 2 fallos son de datos (no hay un usuario de chat que coincida) y del índice OCR (desactivado por diseño); no son regresiones.
- MirAI con proveedor determinista: render de tablas, enlaces, imágenes y HTML hostil, 16/16.
- Cancelación de turnos de MirAI: al cambiar de empresa, al cambiar la autorización y al cerrar sesión; un cancelar desde otra empresa no detiene el turno (pruebas del servidor, del SDK y del cliente).
- Módulo RME3 mínimo instalado de verdad con `homeSearch` y `pulse`: 16 pasos del ciclo de vida (crear, validar, publicar, instalar, aparecer en búsqueda y Pulse, deshabilitar, volver a habilitar, desinstalar con purga). Scripts en `docs/audits/home2/scripts/`.
- Matriz visual: 8 anchos por claro/oscuro; capturas en `docs/audits/home2/h7/`.
- Unitarias y de contrato de los paquetes tocados en verde; `pnpm lint` sin hallazgos; `pnpm build:web` correcto.
- Sin ejecutar: OCR real, dispositivos físicos, lectores de pantalla, la suite de documentación del Hub (§12).

## 11. Pruebas físicas pendientes (checklist)

iPhone (Safari) y Android (Chrome), en claro y oscuro:

- [ ] Material de cristal legible sobre contenido; sin parpadeos al hacer scroll.
- [ ] Scroll vertical fluido con Pulse visible; el gesto horizontal de Pulse no roba el scroll.
- [ ] Teclado virtual: el compositor y los resultados no quedan tapados; el dock sube.
- [ ] Safe areas (muesca, barra de inicio) en dock, botón de Chat y la × de Pulse.
- [ ] Rotación con una búsqueda abierta.
- [ ] Búsqueda, comandos, menciones, borrador de nota.
- [ ] MirAI: enviar, detener, tabla desplazable sin mover la página, abrir en el panel.
- [ ] Cambio de tema con el Home abierto.
- [ ] Cambio de empresa con una búsqueda y con MirAI abierto.
- [ ] Rendimiento percibido en un teléfono de gama media (arranque, primera fila de resultados).
- [ ] VoiceOver / TalkBack: el combobox anuncia resultados y modo MirAI; Pulse anuncia «1 de N»; las tablas se leen por celdas; los chips de registro son botones.

## 12. Limitaciones y bloqueos

| Elemento | Estado |
| --- | --- |
| OCR real con worker | **Pendiente tuyo**: instancia local sin worker; checklist en el §17 |
| Teléfonos físicos y lectores de pantalla | **Pendiente tuyo**: checklist en el §11 |
| Publicación de `@runly-mx/*` | **No hecha**: solo la publica el job protegido de GitHub Actions al empujar `main` del ERP (`pnpm release:shared`, árbol limpio); no se empujó sin tu autorización |
| Compatibilidad del Hub | **No verificable aquí**: el Hub fija el toolchain `0.1.0-source.d7936207...` y rechazará `homeSearch` y `pulse` hasta adoptar los paquetes nuevos (`pnpm shared:adopt`); `tests/mcp-documentation.test.js` no arranca en esta máquina (`TOOLCHAIN_PACKAGE_VERSION_MISMATCH`: los paquetes del registro no están instalados) |
| Documentación del Hub | Sincronizada en el árbol de trabajo (`sync-mcp-docs`) y **sin commit** a propósito: describe campos que su validador actual rechaza |
| Respuestas estructuradas, eventos y streaming de MirAI | No implementados; fuera de alcance |
| `mirai-service.js` en 1006 líneas | Extraer antes de añadir lógica |
| Árbol del ERP | 18 archivos ajenos sin confirmar (Constructor y capturas de H7); no se tocaron ni se incluyeron |

## 13. Estrategia de publicación y actualización manual

Decisión: **no se publicó nada**. Los criterios que no se pueden demostrar localmente (compatibilidad del Hub con los paquetes nuevos, CI del job protegido) impiden publicar. Nunca se sobrescribe `latest`. Pasos, en este orden, todos tuyos:

1. Revisar y empujar `main` del ERP (sin PR). El job protegido publica `@runly-mx/*` con versión `0.1.0-source.<sha>`; anota las versiones y el estado de CI.
2. Hub: `pnpm shared:adopt` con esas versiones, ejecutar sus pruebas (`tests/mcp-documentation.test.js` incluida) y recién entonces confirmar la documentación sincronizada (`node scripts/sync-mcp-docs.mjs ../runly-web`).
3. Web: empujar `runly-web` (docs ya sincronizadas con `sync-help-content.mjs`).
4. Imágenes: desde una copia limpia, `pnpm docker:release` y, en cada VPS, `./update-local.sh`. Nunca `-latest` sin comprobar el SHA. Sin migraciones ni variables nuevas.
5. Si cambia el plugin de Claude/OpenAI: tras desplegar el Hub, reconectar el conector MCP para que relea el esquema y la documentación.

Verificación tras actualizar: `GET /health`; abrir el Inicio, buscar, `/` y `@`; ver «Lo importante ahora»; con la clave de IA, enviar un mensaje a MirAI y detenerlo; instalar un módulo con `homeSearch` y comprobar que aparece en la búsqueda.

## 14. Rollback

Los commits del Home no añaden migraciones: basta volver a la imagen anterior (otras migraciones del repositorio son ajenas a esta serie). Por persona, «Inicio clásico» en el menú de preferencias. Los bloques `homeSearch` y `pulse` de un módulo se ignoran retirándolos del manifiesto; los hilos de MirAI creados por el Home son hilos normales y siguen visibles en el panel.

## 15. Commits y repositorios

| Repositorio | SHA | Estado |
| --- | --- | --- |
| Runly ERP | `be867c96f` (código; este documento va en el commit siguiente) | local, 4+ commits por delante de `origin/main`, sin empujar |
| Runly Web | `7339f80` | local, 2 por delante, sin empujar |
| Developer Hub | `60aa9ec` | sin cambios confirmados; docs sincronizadas sin commit |

Home: H3.1 `18a4b7284`, H4 `dfa4ca9c9`, H5 `3eaf4ea65`, H5.1 `aa6426116` `1aed260c7` `2b759f478` `0b9420bd7`, H6 `3625743c2`, H7 `dd584e022`, cancelación por empresa/cierre de sesión `f1826205c`, ayuda `846eefac8`, banderas de función `be867c96f`. Paquetes publicados: ninguno. Imágenes: ninguna. Migraciones: ninguna. Variables nuevas: ninguna.

## 16. Clasificación por capacidad

| Capacidad | Clasificación |
| --- | --- |
| Compositor, comandos, menciones, búsqueda, Pulse | Apto con condiciones (falta QA físico) |
| MirAI en el Inicio (render, detener, cancelación por empresa y sesión) | Apto con condiciones |
| Búsqueda de OCR | No verificado (checklist §17) |
| Contrato `homeSearch` / `pulse` en el ERP | Apto; verificado con un módulo instalado de verdad |
| Contrato `homeSearch` / `pulse` en el Hub y plugins | **Bloqueado** hasta publicar y adoptar los paquetes (§12) |
| Publicación general | No apta hasta cerrar §11, §17 y el §13 |

## 17. Checklist manual de OCR

Sin datos sintéticos en el índice ni tocar el OCR de producción; usar una instancia con worker y Content Intelligence activado.

- [ ] Subir un PDF o imagen escaneada con un texto único que no exista en otro archivo (p. ej. un folio inventado).
- [ ] Esperar al worker: el archivo pasa a «procesado» y el texto queda indexado.
- [ ] Buscar el texto único desde el Inicio y desde Ctrl+K: aparece en «Archivos/OCR» con un fragmento del texto.
- [ ] Abrir el resultado: lleva al archivo correcto.
- [ ] Con otra persona sin permiso sobre el archivo, la misma búsqueda no lo devuelve.
- [ ] Con otra empresa activa, tampoco aparece.
- [ ] Subir el mismo archivo otra vez: un solo resultado (sin duplicado).
- [ ] Desactivar OCR: los resultados de OCR desaparecen y el resto de la búsqueda sigue igual.
- Defecto: anotar archivo, texto buscado, hora y la respuesta de `GET /search`.

## 18. Cómo registrar un defecto físico

Dispositivo y sistema, navegador, tema, ancho, pasos, esperado frente a obtenido, captura o video. Comportamiento esperado: el Home y los resultados no quedan bajo el teclado, el dock y la × respetan las áreas seguras, el gesto horizontal de Pulse no roba el scroll vertical y con movimiento reducido no hay animaciones.


## 19. Publicación (2026-12-03)

Estado: **publicación parcial; adopción del Hub y las imágenes detenidas por un bloqueo de credenciales.**

| Artefacto | Resultado |
| --- | --- |
| ERP `main` | Empujado hasta `a8cd67a20c1762fd671df5d809f71b45fdb6f2d1` con `git push origin a8cd67a20:main` (solo los 5 commits de Home; los 4 commits del Constructor de otra sesión, `36c1eeaa6`..`dadc03e7d`, quedan locales). CI: Quality Gates, Security Gates, UUID Policy y Supabase Schema Ownership, todos en verde |
| Paquetes | Workflow `Shared packages controlled release`, ejecución 47122062129 (`prepare` y `publish` en verde, https://github.com/Runly-MX/runly-erp/actions/runs/47122062129), revisión `a8cd67a20c17...`. Ocho paquetes, todos `0.1.0-source.a8cd67a20c1762fd671df5d809f71b45fdb6f2d1`: `@runly-mx/core`, `module-engine`, `module-compiler`, `ui`, `sdk`, `preview-runtime`, `studio-interchange`, `website-blocks`. Manifiesto: artefacto `published-shared-package-manifest` de esa ejecución |
| Runly Web | `7339f80` empujado a `main` (sin workflows: no despliega) |
| Developer Hub | `60aa9ec`, sin cambios. Documentación MCP sincronizada descartada del árbol (se regenera con `sync-mcp-docs` tras adoptar) |
| Imágenes Docker | **No construidas**: dependen de la compatibilidad con el Hub |

### Bloqueo

`pnpm shared:adopt --manifest <manifest> --check-only` en el Hub falla con `SHARED_REGISTRY_UNAVAILABLE_OR_UNAUTHORIZED`: el token de `~/.npmrc` responde 401 y el de `gh` (sin `read:packages`) 403 ante `npm.pkg.github.com`. Hace falta un PAT clásico con `read:packages` y acceso a los ocho paquetes. No se usó ningún atajo local.

### Pasos que quedan

1. Hub, desde un árbol limpio, con el PAT en `NPM_CONFIG_USERCONFIG` o `~/.npmrc`: `pnpm shared:adopt --manifest <manifest-publicado.json>` (descargar con `gh run download 47122062129 -n published-shared-package-manifest`); revisar y confirmar locks, `shared-packages.lock.json` y el fixture juntos.
2. Hub: `node scripts/sync-mcp-docs.mjs ../runly-web` y `node --test tests/mcp-documentation.test.js`; después confirmar y empujar el Hub.
3. Imágenes inmutables (nunca `docker:release`, que mueve `-latest`): `pnpm docker:release:selective --images=api,web --ref=a8cd67a20c1762fd671df5d809f71b45fdb6f2d1` (plan), luego `--build` y `--push --confirm=a8cd67a20c17`. Solo escribe `<imagen>-a8cd67a20c17`; `--promote` (mover `-latest`) es decisión tuya. El registro `.artifacts/releases/<sha12>.json` guarda los digests y el digest previo de `-latest` para rollback.
4. Actualizar los VPS tú mismo con `./update-local.sh` del release (sin migraciones ni variables nuevas, confirmado).

### Clasificación

| Área | Estado |
| --- | --- |
| Publicación de artefactos | Paquetes y Web publicados; imágenes pendientes |
| Compatibilidad ERP/Hub | **No verificada** (bloqueo de credenciales) |
| Preparación para actualizar | No lista hasta cerrar Hub e imágenes |
| Validación física y OCR | Pendientes tuyas (§11, §17) |

### Imágenes publicadas (2026-12-03)

Construidas con `release-selective` desde `git archive` del SHA exacto (sin los commits del Constructor) y publicadas solo con etiqueta inmutable; `-latest` no se tocó y no se ejecutó `--promote`. Solo `api` y `web`; `worker` no cambia con Home.

| Imagen | Etiqueta | Digest | `-latest` actual (rollback) |
| --- | --- | --- | --- |
| api | `raulbellosom/runlyerp:api-a8cd67a20c17` | `sha256:64ca65b6b0346118e9f69aa748340c02ca1ace3654af1ddc68dfea6717b1634b` | `sha256:9dca8defa220af21bf9ce5d5ea9fb0b2f6a3271e4a1fe09ea47e8dd52296c603` |
| web | `raulbellosom/runlyerp:web-a8cd67a20c17` | `sha256:a2bfe46e1d5311fac75eaf7b0cd2b295cc2ea1662d5bd917d05cc8d7ee38d4fc` | `sha256:7d04b74215d59727165a34af391d61fa9a5c31a324883513eb0135c74913ef1c` |

Arquitectura: la del `--build` de release-selective (una plataforma, la del anfitrión de build). Registro local: `.artifacts/releases/a8cd67a20c17.json` (ignorado por git). Uso sin `-latest`: en el `.env.local` de la instancia, `RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp:api-a8cd67a20c17` y `RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp:web-a8cd67a20c17`, y luego `./update-local.sh`. Rollback: devolver esas dos variables al digest anterior (`raulbellosom/runlyerp:api-latest@sha256:9dca...`) o quitarlas. Sin migraciones ni variables nuevas.

Hub: sigue sin adoptar. Las credenciales npm de este equipo (`~/.npmrc`, `~/.npmrc-runly`) siguen dando 401 en `npm.pkg.github.com`, incluso tras la reconfiguración indicada.
