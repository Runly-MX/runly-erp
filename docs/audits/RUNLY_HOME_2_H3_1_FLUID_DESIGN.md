# Runly Home 2.0 — H3.1 Runly Fluid Design

Fecha: 2026-12-03. Rama `main`, commit local sin push ni despliegue.

## 1. Objetivo

Convertir el Home en una superficie más suave, flotante y espacial, al estilo de
iOS Liquid Glass y ChatGPT móvil, sin copiar ninguna referencia y sin perder la
identidad Jaguar ni los iconos reales de Runly. El trabajo es solo visual: el motor
de intenciones, los proveedores de búsqueda y las capacidades de H1 a H3 no cambian.

## 2. Decisiones de diseño

| Área | Antes (H3) | Después (H3.1) |
| --- | --- | --- |
| Dock móvil | Bloque rectangular de cristal con borde superior duro y una línea de 2 px como indicador | Ya no hay barra. Una capa transparente y fija deja ver el contenido, que se difumina de forma progresiva. Encima flotan dos cápsulas: el compositor y el selector de vistas |
| Selector de vistas | Pestañas `rounded-md`; en móvil, una línea superior | Cápsula de cristal (`rounded-full`) con una lente clara que se desliza (`layoutId`, solo transformaciones). Debajo de 360 px muestra solo iconos y conserva la etiqueta para lectores de pantalla. En escritorio es fija arriba y el contenido pasa por debajo |
| Compositor | Caja con borde y una fila divisoria de atajos (`/ @ #`) | Superficie de cristal casi sin borde: una cápsula en móvil, radio de 28 px en escritorio. Al enfocarlo se eleva, se aclara y su línea fina toma el color de la marca. No hay fila divisoria: los prefijos aparecen dentro del panel vacío. El panel de resultados usa el mismo material y crece desde el borde del compositor |
| Placeholder | «Busca una persona, un registro…» | Escritorio: «Busca, escribe o realiza una acción...». Móvil: «Busca o ve a cualquier parte...» |
| Saludo | Fecha, «Buenas noches, X.» grande, alineado a la izquierda en móvil | Centrado en todas las anchuras: «Buenas noches, X» pequeño y «¿Qué quieres hacer hoy?» como titular. Se omite la fecha. Se ve bien aunque no haya actividad |
| Accesos rápidos | Dos columnas de tarjetas con borde en móvil | Cuatro teselas en móvil (icono de 56 px con la etiqueta debajo, dos líneas como máximo). Debajo de 340 px, el icono baja a 48 px. En escritorio son cápsulas de cristal |
| Recientes y favoritos | Chips `rounded-md` | Móvil: carrusel horizontal (icono sobre nombre, `snap-x`), con bordes que se desvanecen, sin barra de desplazamiento y sin movimiento automático. Escritorio: cápsulas centradas |
| Inicio clásico | Enlace «Volver al Inicio clásico» dentro de la composición | Menú «Preferencias de Inicio» (`DropdownMenu` de `@runly/ui`) con «Ver todas las aplicaciones (n)» y «Usar Inicio clásico». El cambio sigue siendo reversible desde el Inicio clásico |
| Fondo | Un lavado radial dentro de Inicio | Luz ambiental estática en la raíz `.fluid-home` (dos radiales, sin filtros), con una variante oscura propia sin bloques azules |

Excepción de forma: la regla de radio de Runly (controles `rounded-md` como
máximo) no se aplica al Home 2.0, porque el usuario pidió explícitamente formas de
cápsula. El resto de la aplicación conserva la regla.

## 3. Arquitectura de materiales

Las clases están en `apps/desktop/src/app/home/home-fluid.css`. Ese archivo se
importa desde `WorkspaceHome.jsx`, así que llega en el chunk del Home y no en el
arranque general. No toca `@runly/ui`.

- **Base:** el contenido de lectura (catálogo, widgets) sigue sin cristal.
- **`.fluid-glass`:** relleno translúcido con `backdrop-filter: blur(22px) saturate(170%)`, un brillo interior superior y una línea fina hecha con `box-shadow` en lugar de un borde dibujado. Se usa en el compositor, el selector de vistas, los chips de prefijo, las cápsulas de escritorio y el botón de preferencias. `.fluid-glass-strong` es una variante más densa para el panel de resultados en móvil.
- **`.fluid-pill`:** el estado activo es una lente más clara y elevada, sin contorno. Se usa en la pestaña activa y en la fila seleccionada de los resultados.
- **`.fluid-composer`:** gestiona el estado de foco (fondo, anillo suave, sombra) y solo pinta un elemento.
- **`.fluid-edge`:** el borde de desplazamiento del dock móvil. Tiene dos capas decorativas con `pointer-events: none`: un desenfoque de 3 px enmascarado en degradado (aproxima un desenfoque progresivo) y un degradado de integración hacia el color del fondo. Empieza 2 rem por encima de las cápsulas, así que no hay ninguna línea abrupta.
- **`.fluid-row-fade`:** máscara horizontal para los carruseles.

Capas del dock móvil, de abajo arriba:

1. área de desplazamiento (`main`);
2. `.fluid-edge`;
3. cápsula del compositor (solo en Inicio);
4. cápsula de navegación;
5. `safe-bottom` (`--sab`).

El dock es `sticky` y va al final del flujo. Así el contenido pasa por debajo
mientras el dock está fijado, y el espacio final del scroll sale solo. Solo las
cápsulas reciben toques. Se conservan `bottomReserve`, `miraiInScreen` y
`floatingSuspended` del shell. El teclado móvil sigue usando
`--shell-viewport-height`, que ya mantiene el shell; no se añadieron listeners de
VisualViewport.

## 4. Alternativas de cristal (nivel adaptativo)

| Condición | Resultado |
| --- | --- |
| Navegador sin `backdrop-filter` | Mismo diseño con un tinte casi opaco |
| `prefers-reduced-transparency: reduce` | Sin desenfoque; el cristal usa `--card` |
| `data-fluid="lite"`: `navigator.deviceMemory < 4` o `hardwareConcurrency < 4`, decidido una sola vez | Sin desenfoque y con tinte denso |
| `prefers-reduced-motion` | `MotionConfig reducedMotion="user"` (H1.1); los `active:scale` tienen `motion-reduce` |

No hay desenfoques a pantalla completa, filtros animados, canvas ni shaders, ni
animación ambiental continua. Lo único que se anima son transformaciones y
opacidad. El radio del compositor cambia con una transición CSS de 180 ms sobre un
solo elemento.

## 5. Evidencia visual

Todas las capturas son de un build de producción servido con
`docs/audits/perf-f3/scripts/serve.mjs`. Se usó el usuario y la empresa de pruebas,
y las capturas no contienen datos personales reales.

- **Antes:** build H3 en el puerto 4184.
- **Después:** build H3.1 en el puerto 4185.
- **Capturas completas:** 8 anchuras (320, 360, 390, 430, 768, 1024, 1440 y 1920) × claro y oscuro × 4 escenas, con `docs/audits/home2/scripts/home-fluid-shots.mjs`. No hubo desbordamiento horizontal ni errores de página en ninguna, ni antes ni después (`h31/after/shots-report.json`).
- **Selección en el repositorio:** 11 pares en `docs/audits/home2/h31/before/` y `docs/audits/home2/h31/after/`, que incluyen Inicio a 390 en claro y oscuro, Aplicaciones con scroll bajo el dock, 320 en oscuro, 768, 1440, 1920 y el compositor abierto. Las 57 capturas completas de cada lado se quedan fuera de Git, en el scratchpad de la sesión.
- **Grabación:** `docs/audits/home2/h31/h31-fluid.webm` (1,3 MB, 390 px, oscuro). Muestra el contenido desplazándose bajo el cristal, el cambio de vista con la lente deslizante y el compositor abierto con resultados progresivos. Se genera con `docs/audits/home2/scripts/home-fluid-record.mjs`.

## 6. Mediciones

Medianas de 5 ejecuciones con `home-measure.mjs`, H3 frente a H3.1, contra la
misma API (los tiempos absolutos están dominados por la latencia remota, de unos
84 ms por consulta, no por el render):

| Perfil | Métrica | H3 | H3.1 |
| --- | --- | --- | --- |
| desktop | Home visible / usable | 4909 / 4923 ms | 4898 / 4911 ms |
| desktop | LCP / TBT / CLS | 4856 / 2 / 0 | 4872 / 4 / 0 |
| desktop | JS / total / solicitudes / API | 1683 KB / 2578 KB / 551 / 26 | 1683 KB / 2579 KB / 552 / 26 |
| desktop | Heap / nodos DOM | 17,2 MB / 1369 | 17,1 MB / 1361 |
| mid (CPU ×4, red lenta) | LCP / TBT | 25200 / 820 | 24596 / 890 |
| mid | Long tasks / máxima | 7 / 409 ms | 7 / 376 ms |

Scroll del catálogo de Aplicaciones a 390 px con CPU ×4, 171 fotogramas medidos
con rAF (`home-scroll-frames.mjs`, dos tandas): H3 y H3.1 dan p50 16,7 ms y p95
16,8 ms, sin fotogramas lentos en claro ni en oscuro.

Limitación: Chromium headless compone por software. Esta medida descarta un coste
de main thread, pero no mide el coste de GPU del desenfoque en un teléfono real
(ver §9).

El CSS nuevo pesa unos 1 KB comprimido. No hay dependencias nuevas ni solicitudes
nuevas, y la búsqueda convencional sigue sin hacer ninguna llamada a IA (H2:
35/35, que incluye la comprobación de cero solicitudes al modelo).

## 7. Regresiones (build H3.1)

| Script | Resultado |
| --- | --- |
| `home-validate.mjs` (actualizado: el Inicio clásico se abre desde el menú de preferencias) | 13/13 |
| `home-intents.mjs` | 35/35; p95 de la primera fila 27 ms (H3: 35 ms) |
| `home-context.mjs` | 17/18 |
| lint de `apps/desktop/src/app/home/` | limpio |

El único fallo de `home-context.mjs` es «index has documents matching one of the
terms». Es esperado: el índice OCR sintético de H3 se eliminó y la empresa de
pruebas no tiene contenido OCR real. La búsqueda dentro de documentos sigue
pendiente de validar con OCR real; no se dio por validada.

## 8. Compatibilidad

- Se mantienen el teclado (flechas en las pestañas, combobox ARIA, Escape y Backspace en el chip), los resultados progresivos, la cancelación de búsquedas y la agrupación con el módulo de origen.
- Las filas siguen animándose solo al montarse, no en cada tecla.
- Se mantienen Ctrl+K, la barra superior y «/» enfocando el compositor.
- El botón MirAI del compositor sigue abriendo el panel existente; H4 lo convierte en modo.
- «Mi trabajo» sigue disponible desde Mi espacio y los accesos.

## 9. Riesgos, límites y pendientes

- **Pendiente:** el coste real del desenfoque en un teléfono físico, el teclado real de iOS y Android con las cápsulas, las zonas seguras en un dispositivo con barra de gestos y el lector de pantalla. Solo se emularon en Playwright.
- **Riesgo bajo:** con `deviceMemory` = 4 un teléfono se queda en el nivel completo. Si un dispositivo medio va lento, el umbral se sube en un solo lugar (`FLUID_TIER`).
- **Límite:** sin actividad (empresa de pruebas sin recientes), el Inicio móvil deja aire bajo los accesos. H5 (Pulse) ocupa ese hueco cuando hay señales reales.

## 10. Clasificación

**APTO CON CONDICIONES.** La transformación visual está hecha y sin regresiones
funcionales ni de presupuesto medido. Las condiciones son la validación en un
teléfono físico (desenfoque, teclado, zonas seguras) y con lector de pantalla.

## 11. Commit

`feat(home): H3.1 Runly Fluid Design (materials, floating dock, fluid composer)`, en este cambio.
