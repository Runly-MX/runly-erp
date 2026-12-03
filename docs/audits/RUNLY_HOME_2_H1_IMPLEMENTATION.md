# Runly Home 2.0 — H1 Home visual (V1)

Fecha: 2026-12-02. Alcance autorizado: H0 y H1. No se avanzó a H2-H6.
Plan maestro: `RUNLY_HOME_2_F0_AUDIT.md` §7 (se añadió H7). Línea base:
`RUNLY_HOME_2_H0_BASELINE.md`.

**Clasificación: APTO PARA REVISIÓN VISUAL DEL PROPIETARIO.** Funcionalmente
completo para V1, dentro del presupuesto de rendimiento de H0 y reversible. Falta la
revisión visual del propietario antes de H2, y quedan sin verificar los puntos de §10.

## 1. Hallazgos que guiaron H1

- El Home propio pesa 8.9 KB gzip; casi todo su tiempo es arranque de plataforma (H0). Por tanto, H1 no debe añadir solicitudes ni JS pesado antes del primer pintado.
- El único defecto medible del Home actual era CLS 0.128 / 0.251 (desktop / `mid`), causado por los widgets que llegan tarde encima del catálogo.
- La búsqueda federada, los permisos, los recientes y las acciones rápidas ya existían en Ctrl+K. Se extrajeron a un solo motor en lugar de duplicarlos.
- Stitch: se revisaron los 9 HTML en un navegador real, las 6 imágenes y el design system. Se tomó la jerarquía (saludo, pregunta, compositor protagonista, atajos, vistas separadas, compositor inferior en móvil). No se tomaron la fuente, el CDN, los datos ficticios de Pulse ni los radios grandes; se conservó la identidad Jaguar.

## 2. Línea base contra H1 (mismas condiciones)

Build de producción (`build-web.mjs`, `/app/`) servido con `perf-f3/scripts/serve.mjs` (HTTP/1.1, gzip, caché inmutable), proxy a la API de desarrollo local. Perfiles: `desktop` (sin throttling, 1440x900) y `mid` (CPU x4, 1.6 Mbps, 150 ms RTT, 390x844). Sesión existente, caché HTTP fría, n=3, mediana. Harness: `docs/audits/home2/scripts/home-measure.mjs`.

La BD es la instancia remota de desarrollo (unos 84 ms por consulta), así que **los tiempos absolutos no representan producción**. La comparación es relativa: ambos builds corren en la misma máquina, contra la misma API, en la misma sesión.

`h0b` es una repetición de H0 en la misma sesión que H1, como control de deriva de la máquina.

| Métrica | H0 desktop | H1 desktop | H0 mid | H0b mid (control) | H1 mid |
| --- | --- | --- | --- | --- | --- |
| Home visible (ms) | 4926 | 4898 | 23684 | 24352 | 24368 |
| Home usable (ms) | 4942 | 4912 | 23723 | 24390 | 24404 |
| LCP (ms) | 5008 | **4616** | 24208 | 24620 | **23928** |
| CLS | 0.128 | **0** | 0.251 | 0.251 | **0.001** |
| TBT (ms) | 2 | 1 | 802 | 1072 | 887 |
| Long task máx. (ms) | 52 | 51 | 368 | 432 | 421 |
| Llamadas API | 29 | **26** | 29 | 29 | **26** |
| JS (KB transferidos) | 1661 | 1674 (+13) | 1661 | 1661 | 1674 |
| Archivos JS | 496 | 499 | 496 | 496 | 499 |
| Heap (MB) | 17.2 | 16.7 | 17.3 | 17.3 | 16.8 |
| Nodos DOM | 1813 | 1362 | 1813 | 1813 | 1345 |
| WebSockets | 1 | 1 | 1 | 1 | 1 |

Presupuesto de H0 y resultado:

| Presupuesto | Resultado |
| --- | --- |
| API ≤ 29, ninguna nueva antes del pintado | Cumple: 26. Inicio ya no pide `home.widgets` ni los widgets; solo los pide Mi espacio. |
| JS ≤ 1661 + 15 KB | Cumple: +13 KB y 3 chunks (HomeComposer, motor compartido, ClassicHome diferido). |
| Sin regresión > 15 % en visible, LCP o TBT | Cumple. TBT en `mid` es ruidoso en esta máquina: H0 dio 802 y su repetición 1072; H1 dio 887. |
| CLS ≤ 0.1 | Cumple: 0 / 0.001. |
| 1 WebSocket | Cumple. |

Corrección hecha durante la medición: la primera pasada de H1 dio TBT 1047 en `mid`. El motor construía la lista de módulos, páginas y acciones también con la superficie cerrada, y ahora lo hacían dos superficies (paleta y compositor). Ahora devuelve vacío mientras está inactivo (`useCommandEngine.js`). La paleta cerrada también se beneficia.

El arranque de plataforma (cascada auth → memberships → user/me → runtime/modules y 496 archivos JS por HTTP/1.1) sigue siendo el coste dominante. Queda documentado en H0 como fase separada y no se tocó.

Aviso: el árbol de trabajo contiene cambios sin commit de otra sesión (Archivos, `@runly/ui`). Los dos builds los incluyen, así que se anulan en la comparación, pero no se construyó un control que aísle solo H1.

## 3. Componentes reutilizados

- `GET /search` y sus proveedores con permisos, `useCommandSearch` (debounce y cancelación).
- `buildCommandItems`, los modos por prefijo de `commandQuery`, los recientes de la paleta, `buildPaletteCommands`, `QUICK_ACTIONS`.
- `useRuntimeModules`, `useModuleLauncher`, `useAppViewPrefs` (`app.view`, que ya se carga al arrancar), `recentModules`.
- `HomeWidgetBoard` / `HomeWidgetEditBar` y el catálogo de apps con `AppViewControls`, favoritos y menú contextual.
- `useMiraiStatus`, `openMiraiSidebar`, `paletteAccent`, `ModuleIcon`, y de `@runly/ui`: `ErrorState`, `EmptyState`, `Input`, `Button` y `useIsMobile`.
- La clase `glass-floating` (con su fallback opaco), `.safe-bottom` y `--shell-viewport-height`, que se ajusta al teclado móvil.

## 4. Cambios

1. **Motor único** (`lib/useCommandEngine.js`). La paleta Ctrl+K y el compositor comparten resultados, prefijos, búsqueda federada, recientes y ejecución. Cada superficie conserva su propio input, teclado y layout. La paleta se refactorizó sin cambios visuales.
2. **Atajo.** `isCommandShortcut` acepta Ctrl+K y Cmd+K. Con el compositor montado (Inicio), Ctrl+K lo enfoca y abre sus resultados; fuera del Home abre la paleta normal. En Inicio se ocultan el buscador central de la barra superior y la lupa móvil para no duplicarlos.
3. **Tecla `/`.** Enfoca el compositor si no se está escribiendo en otro sitio (`isTypingTarget`: input, textarea, select, contenteditable). Dentro del compositor, `/` inicial activa el modo módulos de la paleta.
4. **Home 2.0** (`app/home/WorkspaceHome.jsx`). Tres vistas, Inicio, Mi espacio y Aplicaciones, con `?view=` (enlazable, atrás y adelante) y la última vista recordada en `app.view.homeView`. Solo se monta la vista activa, de modo que los widgets no se cargan en Inicio.
5. **Inicio:**
   - Contenido: fecha, saludo con el nombre, "¿Qué quieres hacer hoy?", el compositor protagonista y atajos reales filtrados por los módulos del usuario (Mis mensajes, Nota rápida, Programar reunión, Mi trabajo).
   - Filas "Continuar" (recientes) y "Favoritos", más enlaces a todas las apps y al Inicio clásico.
   - Hueco reservado para Pulse, sin datos ficticios.
   - Al escribir, el saludo pasa a `sr-only` y el compositor sube, para que los resultados quepan sin solaparse.
6. **Compositor** (`app/home/HomeComposer.jsx`):
   - Combobox ARIA (listbox, grupos, `aria-activedescendant`). Flechas, Enter, y Escape (primero limpia, luego cierra).
   - Estados: reposo, foco (recientes), escritura, resultados, modo por prefijo, buscando, error con reintento, sin conexión y sin resultados (con pista de `@` y `#`).
   - "Preguntar a MirAI" solo aparece si MirAI está disponible. Abre el panel existente sin enviar nada, de modo que no hay llamada a Groq.
7. **Mi espacio.** Todos los widgets, con Personalizar, reordenar y Mi trabajo. Un estado vacío compacto con acción, y espacio reservado mientras cargan (CLS 0).
8. **Aplicaciones.** El catálogo completo: favoritos, recientes, grupos, orden, cuadrícula o lista, iconos, acciones y preferencias. Se añade un filtro donde Enter abre la primera coincidencia.
9. **Móvil.** Una barra inferior fija `glass-floating safe-bottom` con el compositor (solo en Inicio) y las 3 vistas. El panel de resultados es opaco, crece hacia arriba y se limita a la altura visible con teclado. Atajos en rejilla 2x2.
10. **Adopción reversible.**
    - `app.view.homeLayout`: `workspace` por defecto, o `classic`. Se cambia con el botón "Nuevo Inicio" del clásico y "Volver al Inicio clásico" del nuevo.
    - El Home clásico se conserva íntegro (`ClassicHome.jsx`) y se carga de forma diferida.
    - Sin migraciones ni cambios de API.

## 5. Archivos

Nuevos:
- `apps/desktop/src/lib/useCommandEngine.js`
- `apps/desktop/src/lib/homeViews.js`
- `apps/desktop/src/lib/__tests__/homeViews.test.js`
- `apps/desktop/src/app/home/WorkspaceHome.jsx`
- `apps/desktop/src/app/home/HomeComposer.jsx`
- `apps/desktop/src/app/home/HomeWidgetsSection.jsx`
- `apps/desktop/src/app/home/HomeAppCatalog.jsx`
- `apps/desktop/src/app/HomeScreen.jsx` (ahora es un selector)
- `docs/audits/home2/scripts/home-shots.mjs`
- `docs/audits/home2/h1-screenshots/*`

Movidos o modificados:
- `app/HomeScreen.jsx` pasa a `app/home/ClassicHome.jsx`.
- `app/home/HomeHeader.jsx` y `HomeWidgetBoard.jsx` (prop `start`, estado vacío).
- `components/CommandPalette.jsx`, `components/Topbar.jsx` y `stores/command.js`.
- `hooks/useAppViewPrefs.js` y `hooks/appViewPrefsDefaults.js`.
- `docs/audits/RUNLY_HOME_2_F0_AUDIT.md` (se añadió H7).

Ningún archivo supera 310 líneas.

## 6. Decisiones visuales y técnicas

- **Identidad Jaguar:**
  - Plus Jakarta Sans y los tokens existentes (`--brand-primary`, `bg-card`, `glass-floating`).
  - Controles con `rounded-md`, como máximo `rounded-lg` en el contenedor del compositor.
  - Selección de fila con relleno plano de marca, sin anillo ni brillo.
  - Sin fuentes nuevas ni CDN de Stitch.
- **Movimiento y efectos.** Un único lavado radial estático detrás del saludo, sin animaciones nuevas, así que reduced motion no se ve afectado. Liquid Glass moderado solo en la barra inferior móvil, con fallback opaco.
- **Composición distinta según dispositivo.** En escritorio, compositor centrado con barra de prefijos y Ctrl K. En móvil, compositor inferior al alcance del pulgar (tipo ChatGPT) y chips de prefijos en el panel de foco.
- **Prefijos en H1.** Se conserva el significado actual de la paleta: `/` módulos, `@` personas, `#` registros, `>` acciones, `?` ayuda. El menú de comandos con `/` del plan (H2) obligará a revisar este mapeo, y se decidirá allí.
- **MirAI en H1.** Solo el acceso visible y el estado de disponibilidad. El chip `@Mirai`, la confirmación y la salida del modo conservando el texto son de H4.
- **Datos reales.** No hay datos ficticios en ningún estado. Pulse queda como hueco comentado.

## 7. Capturas

En `docs/audits/home2/h1-screenshots/`, generadas con `home-shots.mjs` sobre el build de producción y datos de la empresa de pruebas E2E:

| # | Archivo | Contenido |
| --- | --- | --- |
| 1 | `01-inicio-desktop-light.png` | Inicio escritorio, claro |
| 2 | `02-inicio-desktop-dark.png` | Inicio escritorio, oscuro |
| 3 | `03-inicio-mobile-light.png` | Inicio móvil 390, claro |
| 4 | `04-inicio-mobile-dark.png` | Inicio móvil 390, oscuro |
| 5 | `05-composer-focus-desktop.png`, `05b-composer-focus-mobile.png` | Compositor con foco |
| 6 | `06-results-desktop.png`, `06b-results-mobile-dark.png` | Resultados reales ("inv") |
| 7 | `07-space-desktop.png` | Mi espacio escritorio |
| 8 | `08-space-mobile.png` | Mi espacio móvil |
| 9 | `09-apps-desktop.png` | Aplicaciones escritorio |
| 10 | `10-apps-mobile.png` | Aplicaciones móvil |
| 11 | `11-empty-results.png` (+ `07`/`08` estado vacío de widgets) | Estados vacíos |
| 12 | `12-keyboard-nav.png` | Ctrl+K enfoca el compositor, "notas", flechas |
| extra | `13-inicio-320.png`, `14-inicio-1920-dark.png` | Extremos de ancho |

Barrido de anchos: 320, 360, 390, 768, 1024, 1440 y 1920 px, en claro y oscuro, en las 3 vistas. No hubo desbordamiento horizontal ni errores de consola o de página (`errors: 0` en todas las corridas).

## 8. Pruebas

- `node --test apps/desktop/src/lib/__tests__/*.test.js apps/desktop/src/hooks/__tests__/useAppViewPrefs-defaults.test.js`: 188/188. Incluye `homeViews` (vista por URL o guardada, saludo, `isTypingTarget`, atajos filtrados por módulo) y las suites existentes de la paleta.
- ESLint sobre todos los archivos tocados: limpio.
- `build-web.mjs`: correcto.
- E2E visual y teclado (Playwright, build de producción): `home`, `widths`, `views`, `composer` y `keyboard`, con 0 errores.

## 9. Funciones preservadas

- Ctrl+K fuera del Home: la misma paleta, que ahora también acepta Cmd+K.
- Los prefijos, recientes, comandos, acciones rápidas y la búsqueda con ámbito por módulo ("ampliar").
- Widgets: catálogo, personalización, orden y preferencias `home.widgets`.
- Catálogo de apps: favoritos, recientes, grupos, orden, vista y menú contextual.
- El Home clásico completo, a un clic.

## 10. Limitaciones y riesgos

- **No verificado en H1:**
  - Cambio de empresa en caliente con el Home abierto.
  - Persistencia de la vista y del layout entre sesiones (usan `app.view`, ya probado en el clásico, pero no hay E2E específico).
  - Dispositivo táctil real con teclado virtual. El teclado se cubre con `--shell-viewport-height`, comprobado solo en emulación.
  - Lector de pantalla real.
- **Solapes visuales:**
  - En móvil, el botón flotante del chat (del shell) se superpone al borde derecho del panel de prefijos.
  - A 320 px, la pestaña lateral de MirAI roza la tarjeta "Mi trabajo".
  - Ambos son elementos globales existentes; se revisarán en H7.
- **Captura de resultados de escritorio:** la fila resaltada sigue al puntero del harness, que quedó sobre el compositor tras el clic. Es el comportamiento hover esperado.
- **Riesgo de adopción:** `workspace` es el valor por defecto. Quien prefiera el clásico necesita un clic. Si se quiere un despliegue gradual, basta con cambiar el default a `classic` en `appViewPrefsDefaults.js`.

## 11. Pendiente (no autorizado todavía)

H2 motor de intenciones y menú `/`, H3 federación de contenido OCR, H4 MirAI en el compositor (chip, confirmación, cero Groq hasta enviar), H5 Pulse, H6 comandos RME3 y H7 consolidación y RC.

## 12. Commits

Locales en `main`, sin push:
- `feat(command): shared command engine for the palette and the Home composer`
- `feat(home): Home 2.0 with Inicio, Mi espacio and Aplicaciones views`
- `docs(home): H1 implementation report, screenshots and H7 in the plan`
