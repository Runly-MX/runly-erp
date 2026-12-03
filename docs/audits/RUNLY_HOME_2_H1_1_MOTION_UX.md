# Runly Home 2.0 — H1.1 Motion y refinamiento UX

Fecha: 2026-12-02. Alcance autorizado: H1.1, H2 y H3. Este informe cubre H1.1.
Antecedentes: `RUNLY_HOME_2_F0_AUDIT.md` (plan), `RUNLY_HOME_2_H0_BASELINE.md`,
`RUNLY_HOME_2_H1_IMPLEMENTATION.md`. Estado de `main` al empezar: `e1c5e4108`, con
cambios sin commit de otra sesión (Archivos, `@runly/ui`, fixtures de rendimiento)
que no se tocaron.

**Clasificación: APTO.** Movimiento coordinado, destello del buscador corregido en
su causa, solapes resueltos con una regla de composición, presupuesto de
rendimiento respetado. Pendiente solo lo que exige dispositivo físico y lector de
pantalla (§9).

## 1. Auditoría previa de movimiento

- `motion` (v12) ya está en el bundle inicial: lo importa `CommandPalette`, montado de forma eager en `RunlyApp`. Usarlo en el Home cuesta **+3 KB** de código propio, no una dependencia nueva.
- `@runly/ui` ya define utilidades de entrada y salida (`animate-in`, `fade-in-*`, `slide-in-from-*`) que respetan `prefers-reduced-motion`. Se reutilizan para las filas de resultados.
- No había tokens compartidos de duración ni de curva: cada pantalla usaba sus propios valores.

## 2. Runly Motion (`apps/desktop/src/lib/motion.js`)

Tokens compartidos, que animan solo `transform` y `opacity` (los ejecuta el compositor de la GPU):

| Token | Valor | Uso |
| --- | --- | --- |
| `DURATION.feedback` | 100 ms | salida de paneles, hover |
| `DURATION.micro` | 150 ms | apertura del panel de resultados |
| `DURATION.component` | 220 ms | entrada de vista, deslizamiento del compositor |
| `DURATION.view` | 280 ms | entrada de cada elemento del Inicio |
| Salida de vista | 90 ms | la vista saliente se desvanece antes de que entre la nueva |
| `EASE.out` | `[0.22, 1, 0.36, 1]` | entradas |
| `EASE.in` | `[0.4, 0, 1, 1]` | salidas |
| `SHIFT` | 4 / 8 / 16 px | desplazamientos pequeños |
| `STAGGER` | 45 ms | cascada de la entrada |
| `SPRING_SNAP` | resorte 520/40 | indicadores que siguen una selección |

El Home se envuelve en `<MotionConfig reducedMotion="user">`: con movimiento reducido desaparecen las traslaciones y escalas, y se conservan los cambios de opacidad.

## 3. Cambios

1. **Entrada del Inicio** (`HomeInicioView.jsx`).
   - Fecha, saludo, subtítulo, compositor, atajos y filas aparecen en cascada (opacidad + 8 px).
   - Duración total aproximada: 500 ms. El contenido no se retrasa artificialmente: la cascada empieza en el primer fotograma con datos.
   - Se reproduce una vez por carga de página. No se repite al cambiar de vista, al recibir datos del servidor, con contadores ni al escribir.
2. **Selector de vistas** (`HomeViewTabs.jsx`).
   - Un único indicador (`layoutId`) se desliza a la pestaña activa: una cápsula en escritorio y una línea superior en la barra móvil.
   - Las flechas, Inicio y Fin navegan entre pestañas, con tabindex móvil (patrón WAI-ARIA tabs).
3. **Transición entre vistas** (`WorkspaceHome.jsx`).
   - La vista saliente se desvanece en 90 ms y luego entra la nueva desde el lado de la pestaña elegida (`AnimatePresence mode="wait"`).
   - Nunca hay dos vistas superpuestas: la primera versión (`popLayout`) las superponía ~100 ms y se descartó tras revisar los fotogramas.
   - Cada vista recupera su posición de scroll.
   - Solo hay una vista montada a la vez, así que los widgets siguen cargándose únicamente en Mi espacio.
4. **Compositor** (`HomeComposer.jsx`).
   - Estados: hover (borde), foco (anillo de marca), escritura (borde de marca) y búsqueda (la lupa se convierte en indicador de carga).
   - El panel aparece con opacidad + 4 px + escala 0.985 y se cierra con una salida de 100 ms al pulsar Escape.
   - Un único resaltado se desliza a la fila seleccionada, tanto con teclado como con puntero.
   - Las filas solo se animan al montarse: una fila que sobrevive a la siguiente pulsación conserva su clave y no se vuelve a animar. El primer lote tras abrir el panel entra en cascada de 18 ms por fila (máximo 8 filas).
   - Al ocultarse el saludo, el compositor se desliza hacia arriba (FLIP) en lugar de saltar.
   - Nada bloquea teclas: Enter funciona en cualquier fotograma de la animación.
5. **Microinteracciones.**
   - Atajos y apps: elevación de 1 px al pasar el puntero, escala 0.98 al pulsar, anillo con `focus-visible` y mosaico de color en el icono.
   - En móvil, el estado presionado da la respuesta táctil (sin depender de hover).
6. **Refinamiento visual.**
   - Iluminación ambiental: dos degradados radiales estáticos, más intensos en oscuro.
   - Selector con borde y sombra interior. Encabezados de filas con icono (reloj, estrella).
   - Saludo más grande en escritorio (52 px), con tracking ajustado.
7. **Clave duplicada** (defecto previo, también presente en Ctrl+K).
   - Un módulo personalizado con dos entradas de navegación a la misma ruta generaba claves React duplicadas.
   - `buildCommandItems` ahora deduplica por clave, con prueba incluida.

## 4. Causa real del destello del buscador del Topbar

Reproducido con una sonda que lee, en cada fotograma desde el inicio de la navegación, la visibilidad calculada del buscador central (`home-motion.mjs flash`).

- **Causa.** El Topbar decidía la visibilidad con `Boolean(homeFocus)`, que el compositor registraba en un `useEffect`, es decir, después de montarse. Antes de ese momento hay tres ventanas en las que el Home todavía no está montado:
  - la carga diferida de `HomeScreen` (`lazy` + `Suspense`);
  - la espera de la preferencia `app.view`, durante la que `HomeScreen` devuelve `null`;
  - el primer pintado.

  En esas ventanas el Topbar mostraba el buscador.
- **Corrección.**
  - La visibilidad ahora se deriva de la ruta + `app.view` (`isHomeComposerRoute` en `lib/homeViews.js`, hook `useHomeComposerRoute`). Es la misma fuente de verdad que usa el Home para elegir vista y layout.
  - Mientras la preferencia carga, el Home no pinta nada y el valor por defecto es el nuevo Home, así que el buscador permanece oculto.
  - `homeFocus` queda solo para redirigir Ctrl+K al compositor. Sin temporizadores ni CSS de ocultación.
  - El cambio legítimo de contexto (Inicio → Mi espacio) anima la aparición en 200 ms.

| Contexto (build de producción, 1440 px) | H1: fotogramas con buscador | H1.1 |
| --- | --- | --- |
| Inicio, primera carga | 58 (≈1 s) | 0 |
| Inicio, recarga | 120 | 0 |
| Inicio recordado sin `?view=` | 60 | 0 |
| Mi espacio / Aplicaciones / otro módulo | visible (correcto) | visible (correcto) |
| Módulo → Inicio (clic en el logo) | se oculta | se oculta (15 fotogramas de fundido) |

Informes: `home2/h1-1/reports/flash-h1-build.json` y `flash-h1-1-build.json`. Ctrl+K y Cmd+K siguen enfocando el compositor en Inicio y abriendo la paleta en el resto (prueba `typing`).

## 5. Solapes de controles globales

Regla de composición en lugar de subir z-index (`stores/shellLayout.js`):

- **Reserva inferior.** El dock móvil del Home publica su altura (ResizeObserver). La burbuja del chat limita su borde inferior por encima de esa altura (`floatingChatBounds({ reserve })`), también con el teclado abierto.
- **Suspensión.** Mientras el panel del compositor móvil está abierto, la burbuja se aparta: fundido + `inert`.
  - Vuelve al cerrarse el panel.
  - Alternativa accesible: atajo «Mis mensajes», comando de chat de la paleta.
- **MirAI en pantalla.** En el Inicio móvil, el dock ya tiene botón de MirAI, así que la pestaña lateral se retira. Con eso desaparece el roce con «Mi trabajo» a 320 px.
  - La pestaña vuelve en Mi espacio y Aplicaciones.

Medido a 320 y 390 px (`home-motion.mjs mobile`):

| Momento | Burbuja visible | Sobre el dock | Sobre el panel | Pestaña MirAI |
| --- | --- | --- | --- | --- |
| reposo | sí | no | — | no (dock) |
| compositor abierto | no | no | no | no |
| tras cerrar | sí | no | — | no |
| Mi espacio | sí | no | — | sí |

**Elementos globales revisados.** Notificaciones, popovers y modales usan capas propias (z-50 y portales) por encima del dock (z-30) y de la burbuja (z-45), sin conflicto observado.

**Teclado virtual y áreas seguras.** Se respetan mediante `--shell-viewport-height`, `.safe-bottom` y `useKeyboardViewport` de la burbuja. Solo se comprobaron en emulación.

## 6. Pruebas

- `node --test apps/desktop/src/lib/__tests__/*.test.js apps/desktop/src/hooks/__tests__/useAppViewPrefs-defaults.test.js`: todas verdes.
  - Nuevos casos: `isHomeComposerRoute` (7 aserciones) y la deduplicación de claves.
- ESLint limpio en todos los archivos tocados.
- `home-motion.mjs` (servidor de desarrollo + build de producción):
  - destello: 10/10 casos;
  - pestañas rápidas: 7 cambios consecutivos, 3 de ellos a 60 ms, y la vista final coincide con la última pestaña;
  - escritura rápida: 16 caracteres a 35 ms, el valor queda íntegro y hay 1 tarea larga de 61 ms;
  - Escape;
  - móvil a 320 y 390 px;
  - movimiento reducido: el saludo nunca se traslada;
  - 0 errores de consola.
- `home-validate.mjs`: 13/13 comprobaciones, 0 errores:
  - login nuevo;
  - vista recordada tras recargar;
  - buscador del Topbar por vista;
  - cambio de tema;
  - clásico ↔ nuevo con persistencia;
  - cambio de empresa con una búsqueda en curso (el compositor se vacía) y regreso;
  - logout con una búsqueda en curso;
  - nuevo login con las preferencias conservadas.
- `home-shots.mjs`: 320–1920 px, en claro y oscuro, en las 3 vistas, sin desbordamiento horizontal ni errores.

## 7. Rendimiento (build de producción, misma sesión, n=3, mediana)

Las condiciones son las de H0 (`home-measure.mjs`, servidor HTTP/1.1 con gzip y API de desarrollo con BD remota, así que los valores absolutos no representan producción). El control es el build de H1 servido en paralelo.

| Métrica | H1 escritorio | H1.1 escritorio | H1 mid | H1.1 mid |
| --- | --- | --- | --- | --- |
| Home visible (ms) | 4896 | 4926 | 24295 | 23886 |
| LCP (ms) | 4564 (4364–4908) | 4904 | 23956 | 24196 |
| CLS | 0 | 0 | 0.001 | 0 |
| TBT (ms) | 2 | 0 | 684 | 732 |
| Long task máx. (ms) | 52 | 50 | 343 | 345 |
| Llamadas API | 26 | 26 | 26 | 26 |
| JS (KB) | 1674 | 1677 | 1674 | 1677 |
| Heap (MB) | 16.7 | 17.1 | 16.8 | 17.2 |

Todo está dentro del presupuesto de H0 (≤15 % de regresión, ninguna solicitud nueva). El LCP de escritorio sube unos 340 ms en la mediana, aunque queda dentro del rango del control. Es coherente con el fundido del saludo, que es el elemento LCP: Chrome lo registra cuando su opacidad supera 0.

Si se quiere recuperar ese margen, la opción es animar el saludo solo con traslación. No se aplicó porque el fundido es la parte que da continuidad a la entrada.

## 8. Archivos

- **Nuevos:**
  - `lib/motion.js`, `stores/shellLayout.js`, `hooks/useHomeComposerRoute.js`;
  - `app/home/HomeViewTabs.jsx`, `app/home/HomeInicioView.jsx`;
  - `docs/audits/home2/scripts/home-motion.mjs`, `home-filmstrip.mjs`, `home-validate.mjs`;
  - `docs/audits/home2/h1-1/*` (vídeos, tiras de fotogramas, capturas, informes).
- **Modificados:**
  - `app/home/WorkspaceHome.jsx`, `app/home/HomeComposer.jsx`;
  - `components/Topbar.jsx`;
  - `lib/homeViews.js` (y su prueba), `lib/commandPalette.js` (y su prueba);
  - `modules/runly.chat/components/FloatingChatHub.jsx`, `MiraiSidebarHost.jsx`, `lib/floatingChatLayout.js`.

## 9. Evidencia visual

En `docs/audits/home2/h1-1/`:

- `video/`: entrada (claro), pestañas consecutivas, escritura rápida, móvil 390 y movimiento reducido. Son WebM de Playwright.
- `filmstrips/`: fotogramas reales del screencast de Chrome con su tiempo:
  - entrada;
  - cambio de vista en escritorio (oscuro) y en móvil;
  - apertura, selección y cierre del compositor;
  - escritura en móvil.
- `screens/`: Inicio a 320, 390, 768, 1440 y 1920 px, en claro y oscuro; Mi espacio y Aplicaciones; compositor móvil con foco y con resultados.

## 10. Limitaciones y pendientes

- **No verificado:**
  - teléfono físico (teclado virtual real, safe areas reales, gestos);
  - lector de pantalla real.

  Todo lo móvil es emulación de Chromium.
- **Producción:** las mediciones usan la BD remota de desarrollo y no representan producción.
- **Burbuja del chat:** sigue pudiendo tapar contenido en otras pantallas. Es su comportamiento de siempre (arrastrable por el usuario); la regla nueva solo cubre el Home.

## 11. Commit

`feat(home): H1.1 motion system, view transitions and top bar search fix`. Local en `main`, sin push.
