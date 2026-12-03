# Runly Home 2.0 — H3: búsqueda contextual

Fecha: 2026-12-02. Rama: `main` (commit local, sin push ni despliegue).
Alcance: H3 del plan de `RUNLY_HOME_2_F0_AUDIT.md` §7. Contenido de documentos y OCR, mensajes sin leer, acciones sobre personas, identificadores y seguridad transversal. No se avanzó a H4-H7.

## 1. Cambios

Todo pasa por el motor compartido (`useCommandEngine`): la Home y Ctrl+K muestran lo mismo.

| Pieza | Archivo | Qué hace |
| --- | --- | --- |
| Búsqueda en documentos | `lib/useContentSearch.js` | `GET /content/search` progresivo: espera de 450 ms (la general espera 250 ms), mínimo 3 caracteres, `limit=6`. Se cancela con cada pulsación, al cambiar de empresa y al cerrar sesión. Un 403 o el índice desactivado no producen nada visible. |
| Resultados de contexto | `lib/universal/contextResults.js` | `mergeContentResults` (grupo «En el contenido de documentos» y deduplicación contra «Archivos»), `matchKind` (Nombre, Contenido u OCR con página), `unreadItems` y `withPeopleActions`. Todas son funciones puras. |
| Límite del servidor | `services/content-intelligence/service.js` | Parámetro opcional `limit` (de 1 a 50, 50 por defecto): menos candidatos y, por tanto, menos comprobaciones de ACL por candidato. El valor por defecto no cambia el comportamiento de Archivos. |
| Mensajes sin leer | `useCommandEngine.js` | La intención «unread» lee la consulta `["chat-conversations"]`, con la misma clave y el mismo `queryFn` que la insignia del Topbar y el chat flotante. Solo observa mientras la intención está en pantalla. |
| Personas | `performIntent.js` (`message-user`) | Tras cada usuario encontrado (hasta 3) aparece una fila «Enviar mensaje a ...». La fila del usuario abre su perfil («Ver perfil»). |
| Estado | `HomeComposer.jsx`, `CommandPalette.jsx` | «Buscando también dentro de los documentos...» mientras solo falta la parte de contenido. |
| Aislamiento | `useCommandSearch.js` | La empresa activa forma parte de la identidad de la petición: un cambio aborta la petición y descarta su respuesta. |

### 1.1 Contenido y OCR

- **Cuándo se pide.**
  - Sí: texto libre o modo `#`, con Archivos disponible para la persona, sin chip de otro módulo y con la búsqueda general activa.
  - No: frases de comando, `/` y `@` (personas o módulos). Tampoco dentro de un módulo distinto de Archivos hasta que la persona amplía a todos los módulos.
- **Qué se muestra.** El nombre del archivo, un fragmento del texto que devuelve el servidor y una insignia: `OCR · p. 3`, `Contenido · p. 2` o, si el archivo también coincidió por nombre, `Nombre + OCR · p. 1`. La referencia completa y si la coincidencia es aproximada van en el tooltip.
- **Deduplicación.** Si el archivo ya está en «Archivos» (búsqueda por nombre), no se repite: su fila gana la insignia y el fragmento.
- **Sin binarios.** Solo se usan metadatos y el fragmento del servidor. No se piden URL firmadas, miniaturas, vistas previas ni descargas (verificado en la red).
- **Permisos.** El servidor sigue siendo la autoridad. Exige `files.assets.read` y vuelve a comprobar el ACL actual de cada candidato antes de devolver texto. Si la búsqueda en contenido está desactivada (`searchEnabled: false`), responde vacío. El cliente no amplía nada.

### 1.2 Mensajes sin leer

«mensajes sin leer», «chats sin leer» o «mensajes nuevos» muestran la sección «Sin leer»:

- incluye las conversaciones con `unread_count > 0`, sin silenciar y que no son la de MirAI;
- se ordenan por la más reciente, con la cifra como insignia;
- cada una abre su conversación;
- si no hay ninguna, aparece «No tienes mensajes sin leer» con acceso al inbox.

No se carga ningún historial, no se crea otra suscripción a Chat ni otro servicio de mensajes.

### 1.3 Personas

En `@persona` o en texto libre, cada usuario encontrado (proveedor `users`, perfiles de la empresa sin bots) va seguido de «Enviar mensaje a ...». Esa acción solo corre al elegirla. Crea o abre la conversación directa, que el servidor resuelve de forma idempotente tras validar la membresía en la empresa, y navega a ella. No se inician llamadas.

### 1.4 Identificadores

Usan los proveedores existentes de `/search`. `classifyQuery` (H2) solo estrecha la búsqueda en casos inequívocos: un correo o un teléfono preguntan solo a personas. Placas, folios y series se buscan en todos los proveedores permitidos.

## 2. Verificación

### 2.1 Pruebas automáticas

| Prueba | Resultado |
| --- | --- |
| `node --test apps/desktop/src/lib/__tests__/*.test.js` | 205/205 (incluye `universalContext.test.js` con 5 pruebas y `universalIntents.test.js` con 12) |
| `node --test apps/api/src/services/__tests__/search-run-sources.test.js` | 3/3 |
| `pnpm lint` | limpio |

### 2.2 Navegador real

Chromium sobre un build de producción de este árbol, servido en 4185 contra la API local (Playwright):

| Script | Resultado |
| --- | --- |
| `home-context.mjs` (contenido, deduplicación, cancelación, no leídos, personas, Ctrl+K) | 16/16, 0 errores de consola |
| `home-ocr-disabled.mjs` (búsqueda en contenido desactivada) | 3/3 |
| `home-identifiers.mjs` (`E2E-97193`, `97193`) | responden «Vehículos» y «Contactos» |
| Regresión `home-intents.mjs` (H2) | 35/35; tecla a fila p50 12 ms, p95 35 ms |
| Regresión `home-validate.mjs` (H1.1) | 13/13 |

**Índice sintético.** La base local no tiene ningún documento indexado: el OCR de esta instancia está apagado (perfil `OFF`) y no hay worker. Para probar de verdad el SQL de `/content/search`, el ACL y la interfaz, se insertaron temporalmente tres trabajos y páginas **sintéticos** (dos de origen `ocr` y uno `digital`) sobre archivos existentes de Archivos en la empresa de prueba. Se eliminaron al terminar; quedan 0 trabajos en `runly_content.job`. Para el caso «OCR deshabilitado» se puso `searchEnabled: false` en la política de esa empresa y después se restauró la configuración exacta anterior. **Esto no es una prueba del pipeline de OCR**: el texto no lo extrajo el motor de OCR.

**Privacidad de la evidencia.** Las capturas de «Sin leer» y de personas enmascaran las filas y el texto escrito. Los JSON registran el tipo de fila, no nombres ni correos. La grabación cubre solo la parte de documentos.

Evidencia en `docs/audits/home2/h3/`:

- informes `context-report.json`, `ocr-disabled-report.json`, `identifiers-report.json` y `validate-report.json`;
- capturas `content-results`, `content-dedupe`, `ctrlk-content`, `unread`, `people-actions`, `ocr-disabled` e `identifier-1`;
- grabación `h3-context.webm`.

## 3. Matriz de los 26 casos prioritarios

«Emulación» significa viewport de Playwright, no un teléfono físico.

| # | Caso | Evidencia | Estado |
| --- | --- | --- | --- |
| 1 | Entrada fluida al Home | H1.1: sonda por fotograma (opacidad de 0 a 1 entre 65 y 400 ms), filmstrip | Verificado |
| 2 | Cambio animado entre vistas | H1.1: `home-motion` (tabs), vídeos, `mode="wait"` sin solapes | Verificado |
| 3 | Indicador activo suave | H1.1: `layoutId` del indicador, filmstrip | Verificado |
| 4 | Escritura rápida sin bloqueos | H1.1 (typing); H2: tecla a fila p95 35 ms; H3: un solo `/content/search` por pausa | Verificado |
| 5 | Resultados progresivos sin parpadeos | Las filas solo animan al montarse (H1.1); documentos llega después de la búsqueda general con su propio aviso (H3) | Verificado |
| 6 | Búsqueda cancelada | `AbortController` en las dos búsquedas; escritura rápida: 1 petición de contenido (H3) | Verificado |
| 7 | Navbar sin destello | H1.1: 10/10 casos sin fotogramas incorrectos (H1 tenía 58, 120 y 60) | Verificado |
| 8 | Sin solapes de Chat y MirAI en móvil | H1.1: regla del shell (`bottomReserve`, `floatingSuspended`) | Verificado en emulación |
| 9 | Movimiento reducido | H1.1: caso reduced con `MotionConfig reducedMotion="user"` | Verificado en emulación |
| 10 | Navegación por teclado | Flechas, Enter, Escape y Retroceso para quitar el chip (H2); tabs con roving tabindex (H1.1) | Verificado |
| 11 | Comandos `/` | H2: `/`, `/tar`, `/nota texto` | Verificado |
| 12 | Menciones `@` | H2: `@inv`, chip, `@Inventario Cisco`, `@ana`, `@MirAI` | Verificado |
| 13 | Búsqueda limitada a un módulo | H2: `module=runly.inventory`; H3: Ctrl+K dentro de Notas no busca documentos hasta ampliar | Verificado |
| 14 | Sinónimos | H2: «Mis chats», «Abrir conversaciones», «Consultar inventario» | Verificado |
| 15 | Errores ortográficos razonables | H2: «Mensages», distancia acotada (unidad) | Verificado |
| 16 | Búsqueda de personas | H2: `sources=contacts,users,employees`; H3: «Ver perfil» y «Enviar mensaje a» | Verificado |
| 17 | Series y matrículas | H3: la matrícula de prueba `E2E-97193` responde «Vehículos»; series: clasificación en prueba unitaria. La empresa de prueba no tiene artículos con número de serie. | Parcial (series sin datos) |
| 18 | Borrador de nota | H2: «Crear nota «...»» abre el bloc real (`openWithDraft`); la tarea abre el formulario real prellenado sin guardar | Verificado (la nota se creó solo en prueba unitaria; en navegador se verificó la tarea) |
| 19 | Mensajes no leídos | H3: sección «Sin leer» desde la caché, 0 historiales | Verificado |
| 20 | Coincidencias OCR autorizadas | H3: grupo con insignias OCR y Contenido, deduplicación y ACL del servidor; **índice sintético** | Verificado con índice sintético |
| 21 | OCR deshabilitado | H3: `home-ocr-disabled.mjs` 3/3 | Verificado |
| 22 | Cambio de empresa durante una búsqueda | `home-validate` 13/13 (la búsqueda pendiente se descarta); la empresa forma parte de la identidad de la petición | Verificado |
| 23 | Logout con solicitudes pendientes | `home-validate` 13/13 | Verificado |
| 24 | Persistencia de preferencias | `home-validate`: vista recordada, Home clásica y tema | Verificado |
| 25 | Cero peticiones a Groq | H2 y H3: 0 peticiones a Groq, OpenAI, Anthropic o Tavily y 0 mensajes; @MirAI solo abre el panel | Verificado |
| 26 | Sin regresiones frente a H1 | Rendimiento de H1.1 dentro de presupuesto; `home-validate` 13/13 y `home-intents` 35/35 en el build final | Verificado |

## 4. Riesgos y límites

- **Pipeline de OCR sin verificar aquí.** La extracción real no se probó en esta instancia (OCR apagado y sin worker). La integración usa la misma API que la pantalla de Archivos. Queda pendiente una corrida con OCR real en un entorno con el worker activo.
- **Resultados de contenido incompletos.** `limit=6` acota los candidatos antes del filtro de ACL. Si varios candidatos son invisibles para la persona, el grupo puede mostrar menos de 6 resultados aunque existan más visibles. Es el mismo compromiso que ya documenta el servicio («mixed-visibility broad searches can be incomplete»). La búsqueda completa sigue disponible en Archivos.
- **Caché de Chat.** La clave `["chat-conversations"]` no incluye la empresa. Su aislamiento depende de la limpieza que ya hace la app al cambiar de empresa, que es el comportamiento existente de Chat. No se cambió.
- **Grabaciones.** H2 tiene un vídeo de unos 8 MB y H3 uno de unos 4,5 MB, sin recomprimir porque no hay ffmpeg local.
- **Servidor de desarrollo.** El Vite de 5173 tenía en caché un fallo de resolución de archivos nuevos de `@runly/ui` de otra sesión. No se tocaron ni se reinició el servidor; toda la verificación se hizo con builds de producción.

## 5. Pendiente (fuera de H3)

- OCR real de principio a fin con el worker activo.
- Probar series de inventario con datos que las tengan.
- H4 (MirAI en el compositor) ya tiene la base: `@MirAI` abre el panel y «Preguntar a MirAI» lo prellena sin enviar.
- H5-H7 no se iniciaron.

## 6. Clasificación

**Apta para revisión interna.** H3 cumple el alcance con pruebas automáticas y en navegador. Antes de un candidato de versión faltan la corrida con OCR real y la prueba en un dispositivo físico, ambas previstas en H7.
