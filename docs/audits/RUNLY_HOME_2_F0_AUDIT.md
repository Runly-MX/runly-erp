# Runly Home 2.0 (Intelligent Workspace) — Fase 0: auditoría y plan

Fecha: 2026-12-02. Alcance: solo lectura del repositorio y de la referencia de
Stitch (9 HTML, 6 imágenes, `runly_intelligent_workspace_design_system.md`).
No se modificó código. Los nombres, contadores y ejemplos de la referencia son
datos de demostración y no se copian a este repositorio.

Clasificación: **APTO CON CONDICIONES** (ver sección 8).

## 1. Conclusión en una línea

La mayor parte del "motor inteligente" ya existe repartida en tres piezas que no
se hablan: el Home filtra solo aplicaciones, la paleta Ctrl+K busca registros en
más de 20 fuentes, y el OCR tiene su propio buscador. Home 2.0 es sobre todo
**unificar y exponer** lo que hay, más una capa nueva y pequeña de intenciones
deterministas en el cliente.

## 2. Arquitectura real encontrada

### 2.1 Home actual

| Pieza | Archivo | Qué hace |
| --- | --- | --- |
| Pantalla | `apps/desktop/src/app/HomeScreen.jsx` (281 líneas, lazy en `AppEntry.jsx`) | Saludo + buscador + widgets + catálogo de apps por secciones |
| Cabecera | `app/home/HomeHeader.jsx` | Saludo, input, recientes (quitar reciente), acción "Mi trabajo" |
| Búsqueda | `lib/recentModules.js` `filterModulesByQuery` | **Solo filtra aplicaciones instaladas**, Enter abre la primera |
| Apps | `hooks/useModuleLauncher.js`, `app/home/HomeAppTiles.jsx`, `components/ModuleCard.jsx`, `AppViewControls`, `AppContextMenu` | Favoritos, secciones/grupos, cuadrícula/lista, menú contextual, bloqueo offline |
| Widgets | `app/home/HomeWidgetBoard.jsx`, `app/home/widgets/registry`, `lib/homeWidgets.js` | Agregar, quitar, reordenar, tamaño, bandeja |
| Widgets de módulos | `hooks/useContributedWidgets.js` + `GET /home-widgets` (`routes/home-widgets-routes.js`) | Contribuciones declarativas de módulos |
| Preferencias | `useHomeWidgetPrefs` (`home.widgets`), `useAppViewPrefs` (`app.view`) | Persistencia por usuario en `/profile/me/preferences/*` |
| Mi trabajo | `app/WorkScreen.jsx` (ruta `/app/work`) | Vista separada de pendientes |
| Atajo | `/` enfoca el buscador del Home | Choca con `/` como disparador de comandos (ver 6.1) |

### 2.2 Búsqueda universal (ya es federada)

- **Cliente:** `components/CommandPalette.jsx` (425) + `lib/commandPalette.js` (352).
  Ctrl+K global. Tipos de resultado: `module`, `action` (páginas de navegación de
  cada módulo), `record`, `see-all`, `page`, `recent`, y acciones rápidas de
  módulos (`lib/quickActionRegistry.js`, ejecutan código del cliente). Debounce
  200 ms + TanStack Query (`staleTime` 15 s). Incluye entrada para Mirai
  (`openMiraiSidebar`).
- **API:** `GET /search?q=&module=&limit=` (`routes/search-routes.js`,
  `services/search/*`, 1 028 líneas en total).
  - Proveedores estáticos: contactos, usuarios, empleados, ayuda, inventario,
    órdenes/facturas/casos de compra, mensajes de chat, conversaciones de chat,
    cursos LMS, vehículos, automatizaciones, cuentas y movimientos de ledger,
    proyectos, tareas, eventos de calendario, notas, tableros canvas, archivos.
  - Proveedores dinámicos RME3: `custom-module-providers.js` busca en los campos
    marcados `searchable` del Builder, permiso `<model>.read`, respeta la
    desactivación por empresa, caché de 60 s, identificadores validados.
  - Permiso por proveedor (nunca 403 global), tenant vía `resolveTenantContext`,
    `Promise.allSettled` con timeout de 2.5 s por proveedor, ámbito por módulo
    (`?module=`) con fallback a los demás, sugerencias por similitud cuando no
    hay resultados.
  - Coincidencia: tokens AND, insensible a acentos/mayúsculas
    (`lib/search-tokens.js`), orden por prefijo del título. No hay sinónimos,
    plurales, errores ortográficos ni detección de patrones.
- **Límites:** máximo 10 por proveedor, sin paginación (hay `seeAllTarget`), sin
  `AbortSignal` explícito del lado del servidor; cada pulsación con 2+ caracteres
  lanza todos los proveedores permitidos en paralelo.

### 2.3 Archivos y OCR

- `GET /content/search` (`routes/content-intelligence.js`,
  `services/content-intelligence/service.js`): `tsvector` por página,
  variantes de caracteres confundibles (O/0, I/1, B/8) para identificadores,
  revalida ACL de cada candidato antes de devolver texto, cursor paginado.
- **No está conectado a `GET /search`.** El proveedor `files` de la búsqueda
  global solo compara `original_name`. Buscar una serie impresa en un PDF
  escaneado hoy no aparece en Ctrl+K ni en el Home.
- Coste: la revalidación de ACL es una consulta por candidato; con ~84 ms por
  consulta en desarrollo local, el proveedor necesita un límite bajo (3).

### 2.4 Mirai

- Rutas `/chat/mirai*` (estado, hilos, propuestas, TTS) bajo `chat.mirai.use`.
- Ya existe: registro de capacidades por módulo (`mirai-capability-registry.js`),
  bucle de herramientas (`mirai-tool-loop.js`), herramientas por módulo,
  **propuestas con confirmar/cancelar** (`mirai-proposal-*`) que cubren la
  "vista previa estructurada" pedida, búsqueda web opcional, contexto de página
  (`mirai-scoped-context.js`), panel lateral global (`MiraiSidebarHost`).
- Sin `GROQ_API_KEY` el estado reporta no disponible y la UI oculta la pestaña.
- **Falta:** streaming (no se encontró SSE en Mirai) y cancelación de una
  respuesta en curso.

### 2.5 Comandos existentes

- Comandos `/` del compositor de chat (`chat-commands-service.js`: estado, no
  molestar, tareas, proyectos). Son específicos del chat.
- Acciones rápidas de la paleta (`quickActionRegistry`), definidas en el cliente
  por módulo oficial. No hay un registro declarativo en manifiestos.

### 2.6 Rendimiento (línea base existente)

`docs/audits/RUNLY_PERFORMANCE_F3_BASELINE.md`: con sesión existente, Home en
perfil móvil medio tiene LCP 34 s, CLS 0.25, 34 llamadas y 4.2 MB; sin
throttling LCP 5.4 s. Objetivo documentado: LCP <= 4 s, <= 25 solicitudes,
<= 150 KB de API. F3.4 ya difirió el primer `sync/pull` 4 s. Home, Work y la
paleta están en lazy. Llamadas duplicadas conocidas: `/notifications/summary`
x2, `/user/me` x2, `/help/resolve` x2.

## 3. Qué se reutiliza, qué evoluciona, qué es nuevo

| Capacidad pedida | Estado | Decisión |
| --- | --- | --- |
| Búsqueda federada con permisos | Existe (`/search`, 20+ fuentes + RME3) | Reutilizar tal cual |
| `@Módulo` como ámbito | Existe en API (`?module=`) | Solo UI: chip de ámbito |
| Navegación a páginas de módulos | Existe (`kind: action` de la paleta) | Reutilizar |
| Acciones rápidas / `/comando` | Parcial (registro en cliente) | Evolucionar: alias + categoría en el mismo registro |
| Intenciones, sinónimos, errores | No existe | **Nuevo**, puro y en cliente (< 50 ms) |
| Patrones (serie, matrícula, folio, correo, teléfono) | No existe | **Nuevo**, decide qué proveedores consultar primero, nunca excluye |
| OCR desde Home | Existe aparte | Nuevo proveedor `files_content` que delega en `/content/search` |
| "Mensajes no leídos" | Datos existen (filtro `unread` del sidebar de chat) | Intención que navega al inbox filtrado |
| Texto libre a nota/tarea | Notas rápidas y tareas existen | Sugerencia que abre el editor con borrador; nunca crea sola |
| Mirai explícito | Existe (panel + propuestas) | Modo del compositor que entrega el texto al panel existente al enviar |
| Streaming/cancelación IA | No existe | Fase posterior, no bloquea V1-V2 |
| Pulse (tarjetas) | Fuentes existen: `/notifications/summary`, `/automation-approvals/mine`, widgets | **Nuevo** compositor en cliente sin endpoints ni polling nuevos |
| Widgets / Mi espacio | Existe completo | Mover a la vista "Mi espacio" sin reescribir |
| Apps | Existe completo | Mover a la vista "Apps" sin reescribir |
| Contrato declarativo de módulos | RME3 ya aporta entidades vía `searchable` | Extender después con comandos de navegación validados (V4) |
| Feature flag | No hay sistema de flags en el cliente | Preferencia de usuario `app.view.homeLayout` (`classic` / `workspace`) |

## 4. Diferencias con la propuesta de Stitch

- **Tipografía:** Stitch añade Jost, Radio Canada Big y Spline Sans Mono. Se
  mantiene la tipografía de Runly; solo se usa `tabular-nums`/mono del sistema
  para series y matrículas. Tres familias nuevas costarían peso de carga en el
  peor punto medido (Home móvil).
- **Color:** Stitch introduce un azul cobalto como primario y su propia escala
  Material. Se mantienen los tokens HSL de Runly (`--primary`, `--muted`...) y
  el color de cada módulo como acento.
- **Radios:** Stitch usa 20-28 px en el compositor y píldoras. La identidad de
  Runly limita controles a `rounded-md`; el compositor puede ser una superficie
  (no un control) con radio de tarjeta, y las sugerencias van como filas, no
  píldoras.
- **Liquid Glass y fondo con gradientes:** solo en el compositor fijo inferior
  de móvil y al hacer scroll en escritorio, con fallback opaco. El baseline
  móvil ya pide evaluar `backdrop-blur` (F3.6).
- **Script de demo:** reconoce cinco consultas fijas; se descarta.
- **Barra superior propia y selector de empresa:** ya existen en el shell; no se
  duplican.
- **Carpeta `components/`:** referenciada por el documento pero ausente; no se
  necesita, se usa `@runly/ui`.
- **Burbujas de chat para resultados:** no; los resultados son filas agrupadas
  por origen, como la paleta.

## 5. Arquitectura propuesta

```
Home composer ─┐                     ┌─ intents (sinónimos, verbos, typos)
               ├─ resolveUniversal ──┼─ patterns (serie/placa/folio/email/tel)
Ctrl+K palette ┘   (cliente, puro)   ├─ apps + páginas + quickActions (/)
                                     └─ ámbito @módulo / modo Mirai
                         │
                         ├─ resultados locales: inmediatos (< 50 ms)
                         └─ GET /search (?module=, hint de patrón)  ── debounce + AbortSignal
                                 └─ + proveedor files_content (OCR, límite 3)
```

- Un solo módulo puro `apps/desktop/src/lib/universal/` (normalizar, intenciones,
  patrones, ranking) que consumen el Home y `commandPalette.js`. Sin
  dependencias nuevas; distancia de edición propia (<= 1 error en palabras de 4+
  letras, <= 2 en 8+).
- Ranking explicable en este orden: comando explícito, coincidencia exacta,
  intención, entidad, parcial, uso reciente, alternativas. Con varias entidades
  se muestran todas con su módulo; Enter nunca elige un registro ambiguo.
- Destinos solo desde rutas declaradas (navegación de manifiestos, registro de
  acciones, `target` del servidor). Nunca se concatena texto del usuario.
- `@Mirai` es un **chip estructural** que solo se crea al elegirlo en el menú de
  `@` o con el botón; escribir la palabra no activa nada. Enviar abre el panel
  Mirai existente con el texto; cero solicitudes antes de enviar.
- Cachés de TanStack con clave `[companyId, query, scope]`; al cambiar de
  empresa o cerrar sesión se invalidan con los mecanismos actuales.

## 6. Riesgos

1. **Atajos:** `/` hoy enfoca el buscador del Home. Propuesta: `/` fuera de un
   campo enfoca el compositor y además abre el menú de comandos. Ctrl+K sigue
   abriendo la paleta global en todas las pantallas; en el Home enfoca el
   compositor (misma lógica, distinta superficie).
2. **Carga de BD:** cada consulta lanza ~22 proveedores en paralelo. Con
   intención o patrón reconocido se consulta primero el subconjunto pertinente y
   el resto en segundo plano. Medir antes de añadir índices.
3. **OCR y ACL:** el proveedor `files_content` debe reutilizar el `authorized`
   del servicio de contenido, nunca una consulta paralela con otra regla.
4. **Objetivo de 300 ms remoto:** en desarrollo local (~84 ms por consulta a la
   BD remota) no es medible con honestidad; se mide en el entorno de referencia
   o se reporta como no verificado.
5. **Regresión de Home:** el rediseño no debe añadir llamadas al arranque. Pulse
   usa datos que ya se piden (`/notifications/summary`, aprobaciones).
6. **Dos buscadores:** si el Home y la paleta no comparten el resolvedor,
   divergen. Es condición del plan.
7. **Tamaño de archivos:** `HomeScreen.jsx` se divide por vista al crecer.
8. **Coordinación:** otras sesiones tocan `CommandPalette`/búsqueda (compras,
   OCR recientes). Revisar `git log` del área antes de cada fase.

## 7. Plan definitivo por fases

Cada fase: spec + plan en `docs/superpowers/`, commit local, informe con
clasificación. Sin push ni despliegue sin autorización.

| Fase | Entrega | Verificación |
| --- | --- | --- |
| **H0 Baseline** | Medición actual de Home (LCP, solicitudes, bytes, long tasks) con `docs/audits/perf-f3/scripts` en escritorio y perfil móvil; tiempos de `/search` por proveedor | Tabla en este documento |
| **H1 Home visual (V1)** | Tres vistas (Inicio, Mi espacio, Apps) en `/app` con `?view=`; vista recordada en `app.view`; `homeLayout` classic/workspace; compositor grande con búsqueda actual + resultados de `/search`; móvil con compositor inferior y barra de 3 vistas; Mi trabajo enlazado desde Mi espacio | Playwright 320-1920 px, claro/oscuro, teclado móvil; widgets y apps sin pérdida |
| **H1.1 Motion y UX** | Runly Motion (tokens en `lib/motion.js` sobre `motion`, ya en el bundle); entrada del Inicio, indicador deslizante, transición entre vistas, estados del compositor; buscador del Topbar derivado de ruta + `app.view` (sin destello); regla de composición del shell para chat flotante y pestaña MirAI | `home-motion.mjs` (sonda por fotograma, vídeos), `home-filmstrip.mjs`, `home-validate.mjs`; presupuesto H0 |
| **H2 Motor de intenciones (V2)** | `lib/universal/` compartido con la paleta; sinónimos, typos, patrones; `/` comandos (registro de acciones con alias); `@` personas y ámbitos con chip; texto libre a borrador de nota/tarea | `node --test` del resolvedor con los casos de aceptación 1-8; p95 local < 50 ms. **Hecho 2026-12-02**: `RUNLY_HOME_2_H2_INTENT_ENGINE.md` |
| **H3 Federación** | Proveedor `files_content`; intención "no leídos" al inbox filtrado; hint de patrón a `/search`; `AbortSignal` de TanStack en el SDK | Tests de proveedor (ACL, empresa, límite); E2E con OCR real. **Hecho 2026-12-02** con índice sintético (OCR real pendiente): `RUNLY_HOME_2_H3_CONTEXTUAL_SEARCH.md` |
| **H3.1 Runly Fluid Design** | Sistema de materiales del Home (base, cristal flotante, estado activo por profundidad); dock móvil sin barra (borde de desplazamiento progresivo, cápsulas de compositor y vistas); compositor orgánico con resultados del mismo material; saludo centrado; accesos como teselas; carruseles de recientes/favoritos; Inicio clásico en menú de preferencias; nivel de cristal adaptativo con alternativas | Capturas antes/después 320-1920 claro/oscuro, regresiones H1.1/H2/H3, presupuesto H3. **Hecho 2026-12-03**: `RUNLY_HOME_2_H3_1_FLUID_DESIGN.md` |
| **H4 Mirai en el compositor (V3)** | Modo MirAI en el compositor (botón, mención, `@MirAI` inicial como chip); conversación integrada reutilizando el panel existente; streaming y cancelación solo si el proveedor y el transporte lo permiten | E2E: cero llamadas al modelo hasta enviar; sin clave todo lo demás funciona. **Hecho 2026-12-03** (cancelación real, sin streaming): `RUNLY_HOME_2_H4_MIRAI_INTEGRATION.md` |
| **H5 Pulse** | Pila de tarjetas con prioridad, descarte por sesión, desde cachés y contadores existentes | Recuento de solicitudes justificado y medido frente a H3. **Hecho 2026-12-03** (+3 consultas diferidas compartidas con Mi espacio): `RUNLY_HOME_2_H5_PULSE.md` |
| **H6 RME3 (V4)** | Comandos de navegación declarativos para módulos personalizados, validados contra sus propias rutas; docs de developers actualizados | Tests de validación del contrato; un módulo de prueba | **Hecho 2026-12-03** (contrato `homeSearch` + `pulse`, validado con fixtures; sin módulo instalado ni Hub actualizado): `RUNLY_HOME_2_H6_RME3_EXTENSIBILITY.md`. Antes, H5.1 (respuestas enriquecidas y solape): `RUNLY_HOME_2_H5_1_RICH_RESPONSE_REFINEMENT.md`
| **H7 Consolidación y RC** | Seguridad (ACL de cada proveedor e intención, sin fuga entre empresas, ningún envío a Groq sin confirmación), accesibilidad (combobox ARIA, foco, lector de pantalla, reduced motion, contraste), rendimiento (presupuesto H0 vs H7 en escritorio y `mid`), retirada o permanencia del Home clásico, limpieza de código y documentación final; candidato de versión | Informe RC con matriz de verificación, mediciones con `docs/audits/home2/scripts/home-measure.mjs` y E2E completos | **Hecho parcialmente 2026-12-03**: candidato local APTO CON CONDICIONES (OCR real, dispositivos físicos y medición final pendientes): `RUNLY_HOME_2_H7_CONSOLIDATION.md`, `../RUNLY_HOME_2_RELEASE_CANDIDATE.md`
| **Después** | Lo que H4 documente como no viable de streaming o cancelación | Según el informe H4 |

## 8. Viabilidad

**APTO CON CONDICIONES:**

- El Home y la paleta comparten el mismo resolvedor (riesgo 6).
- H1 no aumenta las solicitudes de arranque respecto a H0.
- La tipografía y los tokens de Runly se mantienen; Stitch es referencia de
  composición, no de sistema visual.
- El objetivo de 300 ms se valida fuera de la BD remota de desarrollo o se
  declara no verificado.
