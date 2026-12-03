# Runly Home 2.0 — H5 Runly Pulse

Fecha: 2026-12-03. Rama `main`, commit local sin push ni despliegue.

## 1. Objetivo

Mostrar en Inicio una pila pequeña de tarjetas contextuales («lo importante ahora»).
No usa IA ni texto generado, no consulta todos los módulos y no inventa actividad. Las
tarjetas salen de datos que el Home ya tiene o que comparte con Mi espacio, y se ordenan
con reglas explicables.

## 2. Fuentes y presupuesto de solicitudes

| Fuente | Consulta | Coste añadido |
| --- | --- | --- |
| Mensajes sin leer | Contadores de notificaciones (`/notifications/summary`). Misma clave y misma función que la campana de la barra superior (`NOTIFICATION_SUMMARY_KEY`) | **0**: se sirve desde la caché de la campana |
| Próximo evento | `runly.calendar.listEvents`, ahora → +7 días. Misma clave que el widget Agenda | 1, solo con `runly.calendar` instalado |
| Tareas vencidas, de hoy o de mañana | `runly.projects.listMyTasks`. Misma clave que el widget Mis tareas | 1, solo con `runly.projects` |
| Aprobaciones pendientes | `/automation-approvals/mine`. Misma clave que `usePendingWidgetAccess` (Mi espacio y Mi trabajo); la API solo exige ser el aprobador | 1 |

- **Diferidas:** las tres consultas con coste esperan a `requestIdleCallback` (1,5 s como máximo), es decir, a que el Home esté en pantalla. En el navegador salieron entre 10 y 11 ms después de montarse la vista, nunca antes.
- **Sin sondeo propio:** `staleTime` de 60 s, compartido con los widgets. Al entrar después en Mi espacio o en Mi trabajo, sus widgets salen de la misma caché.
- **Medido:** las llamadas a la API al abrir Inicio pasan de 26 a 29 (+3, como se diseñó). Ninguna fuente nueva en el backend.
- **Fuentes descartadas en esta fase:**
  - avisos generales: no tienen pantalla de destino propia y solo abren la campana;
  - documentos procesados por OCR: el OCR real sigue pendiente (H3);
  - actividad reciente: costaría otra consulta sin una acción clara.

## 3. Reglas de prioridad (`lib/pulse.js`)

| Regla | Prioridad |
| --- | --- |
| Evento que empieza en menos de 60 min | 95 |
| Aprobaciones que esperan tu decisión | 90 |
| Tareas vencidas | 85 |
| Tareas que vencen hoy | 75 |
| Próximo evento de hoy (menos de 12 h) | 70 |
| Mensajes sin leer | 60 + número de mensajes (como máximo +10) |
| Tareas que vencen mañana | 55 |

- **Explicación:** cada tarjeta dice por qué está ahí (`reason`), por ejemplo «Ya pasó su fecha» o «Empieza en menos de una hora».
- **Agrupación:** varias tareas del mismo tipo forman una sola tarjeta («2 tareas vencidas · Diseñar pantalla y 1 más»). Como máximo hay 5 tarjetas.
- **Caducidad:** no aparecen eventos pasados, de todo el día ni a más de 12 h; las tareas solo cuando vencen hasta mañana. Los datos se recalculan con cada actualización de la caché.
- **Descarte:** dura la sesión (`sessionStorage`) y va ligado a la firma del contenido. Si cambia algo (llega otro mensaje, se añade una tarea, se mueve el evento), la tarjeta vuelve.
- **Aislamiento:** todas las consultas son de la API, que filtra por usuario y empresa. Las claves incluyen el token, y al cambiar de empresa se vacía la caché (`clearCompanyQueryCache`). No se muestra nada de módulos que la persona no tiene: la tarjeta de mensajes exige `runly.chat`.

## 4. Diseño

- La tarjeta actual es de cristal denso, con un icono en tesela de color (rojo para lo vencido, violeta para tareas y mensajes, azul para eventos, ámbar para aprobaciones), título, detalle y motivo. Detrás asoman, como pila estática, hasta dos tarjetas más.
- **Cambiar de tarjeta:**
  - deslizar en horizontal: un gesto táctil real cambia la tarjeta sin abrirla, y `touch-pan-y` mantiene el scroll vertical;
  - botones anterior y siguiente;
  - flechas del teclado;
  - el contador «1 de N» se anuncia con `aria-live`.
- Sin auto-carrusel ni puntos de página. Con una sola tarjeta no aparecen controles.
- **Acciones:** tocar la tarjeta abre el recurso (evento, tarea, Mi trabajo o bandeja de Chat). La × la descarta.
- **Vacío:** si no hay nada que decir, no se pinta nada; no queda hueco.
- **Movimiento:** una entrada de 220 ms y un desplazamiento lateral con el resorte de H1.1, solo transformaciones y opacidad. Con `reduced-motion` cambiar de tarjeta sigue funcionando (verificado).
- **Lugar:** debajo de los accesos y encima de recientes y favoritos. Así no empuja el compositor ni los accesos cuando llegan los datos (CLS 0).

## 5. Extensibilidad (H6)

`buildPulseCards` recibe datos ya cargados y devuelve tarjetas con una forma estable:
`id`, `signature`, `priority`, `reason`, `icon`, `accent`, `title`, `detail` y
`target`. En H6 un módulo podrá aportar tarjetas declarando una consulta y una
plantilla, validadas como sus comandos. No se implementa ahora.

## 6. Mediciones (medianas de 5 ejecuciones, `home-measure.mjs`)

| Perfil | Métrica | H4 | H5 |
| --- | --- | --- | --- |
| desktop | Home visible / usable | 4926 / — ms | 4919 / 4934 ms |
| desktop | LCP / TBT / CLS | 4852 / 1 / 0 | 4992 / 5 / 0 |
| desktop | Llamadas a la API / KB de API | 26 / 261 | 29 / 264 |
| desktop | JS / solicitudes / heap | 1688 KB / 557 / 17,2 MB | 1691 KB / 559 / 17,4 MB |
| mid | LCP / TBT | 24528 / 750 | 25052 / 962 |
| mid | Long tasks / máxima | 7 / — | 7 / 378 ms |

- **LCP:** +140 ms en desktop, dentro de la variación de una API con BD remota (H3 a H3.1 osciló ±250 ms entre ejecuciones).
- **TBT en mid:** queda en el rango de H3 (820) y H3.1 (890).
- **Coste de Pulse:** +3 KB de JS, +3 llamadas diferidas y CLS sin cambios.

## 7. Pruebas

| Prueba | Resultado |
| --- | --- |
| `lib/__tests__/pulse.test.js` (nuevo): sin datos no hay tarjetas; orden por reglas; caducidad de eventos; descarte ligado a la firma | 4/4 |
| `home-pulse.mjs` (nuevo, navegador) | 17/17 |
| `home-validate.mjs` | 13/13 |
| `home-intents.mjs` | 35/35 |
| `home-context.mjs` | 17/18 (índice OCR vacío, ver H3.1 §7) |
| lint | limpio |

`home-pulse.mjs` comprueba lo siguiente:

- una solicitud como máximo por fuente, y diferidas;
- cero llamadas a IA;
- tarjetas reales de la empresa de pruebas: «2 tareas vencidas» y «6 mensajes sin leer»;
- flechas, botón anterior, arrastre y gesto táctil;
- descarte que se mantiene al recargar;
- abrir una tarjeta lleva a su recurso (`/app/work`);
- vacío sin sección;
- 390 claro/oscuro y 320 sin desbordamiento;
- `reduced-motion`.

Evidencia en `docs/audits/home2/h5/`: capturas 1440 claro, 390 claro/oscuro, 320 y
vacío, `h5-pulse.webm` (0,6 MB, 390 oscuro: deslizar, botones, descartar), mediciones
e informes.

## 8. Riesgos, límites y pendientes

- **Límite:** a 320 × 640, el botón flotante global de Chat puede tapar la × de la tarjeta hasta que se hace scroll. Ese botón es comportamiento del shell, no de Pulse.
- **Límite:** sin realtime propio. Los contadores de mensajes se refrescan con la campana (realtime y latido), y la agenda, las tareas y las aprobaciones cada 60 s o al volver al Home.
- **Pendiente:** lector de pantalla real y teléfono físico (gesto y scroll vertical a la vez).

## 9. Validaciones pendientes de fases anteriores (sección 28)

| Validación | Estado |
| --- | --- |
| OCR real con el worker | **Pendiente.** La instancia local tiene el OCR desactivado y no hay worker. No se sustituyó por un índice sintético en esta fase |
| Seriales de inventario | **Pendiente.** No hay datos de seriales en la empresa de pruebas |
| Borrador real de nota | Cubierto por `home-intents.mjs` (abre el editor con el texto y no guarda nada) |
| Cambio de empresa | Cubierto por `home-validate.mjs` (13/13, incluye el cambio de empresa) |
| Preferencias | El Inicio clásico, ahora desde el menú de preferencias, y la vista recordada están cubiertos por `home-validate.mjs` |
| Teléfono físico, teclado real, lector de pantalla | **Pendientes.** Solo hay emulación en Playwright; sin dispositivo en esta sesión |

## 10. Clasificación

**APTO CON CONDICIONES.** Pulse funciona con datos reales y reglas explicables, sin IA,
con tres consultas diferidas que comparte con Mi espacio y sin hueco cuando no hay
nada. Condición: QA en un teléfono físico y con lector de pantalla.

## 11. Commit

`feat(home): H5 Runly Pulse (contextual cards from shared caches)`, en este cambio.
