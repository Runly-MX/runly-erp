# Runly Home 2.0 — H7 Consolidación

Fecha: 2026-12-03. Rama `main`, commits locales, sin push, sin despliegue, sin imágenes ni paquetes publicados.

Regla de este informe: una fila solo es «validada» con la prueba que se ejecutó en esta sesión o que consta en el informe de su fase. Lo que no se ejecutó figura como pendiente o bloqueado.

## 1. Matriz de funcionalidades y pruebas

Niveles: **I** implementado · **U** pruebas unitarias · **G** integración / API · **N** navegador (Chromium emulado) · **P** proveedor real · **D** dispositivo físico.

| Fase | Funcionalidad | I | U | G | N | P | D | Notas |
| --- | --- | - | - | - | - | - | - | --- |
| H0-H1.1 | Línea base, carga diferida, movimiento | sí | sí | — | sí | — | no | Medidas en H0/H1/H1.1 |
| H2 | Motor de intenciones, comandos `/`, menciones `@`, borradores | sí | sí | — | sí | — | no | `home-intents.mjs` (ver §2) |
| H3 | Búsqueda contextual, proveedores, no leídos | sí | sí | sí | sí | — | no | |
| H3 | Búsqueda dentro de archivos por **OCR real** | sí | sí | no | no | no | no | **Bloqueado** (§3.1) |
| H3 | Números de serie / etiquetas de activo | sí | — | sí | no | — | no | **Validado por API** (§3.2) |
| H3 | Borrador de nota desde el Home | sí | — | — | sí | — | no | `home-intents.mjs` (abre el editor y no guarda) |
| H3.1 | Runly Fluid Design | sí | — | — | sí | — | **no** | Cristal real en iPhone/Android: pendiente |
| H4 | MirAI en el compositor, cancelación | sí | sí | sí | sí | sí (H4) | no | `home-mirai.mjs` usa Groq real; **no se repitió** en H7 (§5) |
| H5 | Pulse | sí | sí | — | sí | — | no | `home-pulse.mjs` |
| H5.1 | Tablas y encabezados en respuestas de MirAI | sí | sí | — | sí (ad hoc) | no | no | Mensajes simulados; ver H5.1 |
| H5.1 | Solape Chat / Pulse | sí | — | — | sí (ad hoc) | — | no | 320 px |
| H5.1 | Respuestas estructuradas, eventos, streaming | no | — | — | — | — | — | Diseño documentado |
| H6 | `homeSearch`, `pulse` de módulos | sí | sí | — | no | — | — | Con fixtures; sin módulo instalado |
| H7 | Multiempresa y sesión | sí | — | — | sí | — | — | `home-validate.mjs` 13/13 |

## 2. Pruebas ejecutadas en H7

| Prueba | Resultado |
| --- | --- |
| `module-engine` + `module-compiler` + `desktop/src/lib` (`node --test`) | 568/568 |
| ESLint de los directorios tocados | limpio |
| `home-validate.mjs` (nuevo login, vista recordada, tema, Home clásico, cambio de empresa con búsqueda, cierre de sesión con búsqueda, nuevo login) | 13/13 |
| `home-intents.mjs` | **no ejecutada** (§2.1) |
| `home-pulse.mjs` | **no ejecutada** (§2.1) |
| Comprobaciones ad hoc de H5.1 (tabla, XSS, Pulse a 320) | pasan |
| `pnpm build:web` | correcto |

### 2.1 Suites del navegador

`home-intents.mjs` y `home-pulse.mjs` **no se pudieron volver a ejecutar en H7**: el estado de sesión guardado no restauró el inicio de sesión (la pantalla del Home no apareció y la ejecución terminó por tiempo). No se investigó más. Siguen vigentes sus últimos resultados (H2: 35/35 y H5: 17/17, anteriores a los cambios de H5.1/H6). Los cambios de H6 en `intents.js`/`commands.js`/`universalItems.js` se cubren con `universalIntents.test.js` y `moduleContributions.test.js` (unitarias), no con el navegador.

### 2.2 Compilación

`pnpm build:web` (apps/desktop): correcto (exit 0).

## 3. Pendientes de fases anteriores

### 3.1 OCR real — **bloqueado**

La instancia local tiene el OCR desactivado y no hay worker de OCR. No se sustituyó por un índice insertado a mano (H3 §7 sigue así). Lo que hay hoy: el proveedor se desactiva sin romper la búsqueda (`home-ocr-disabled.mjs`, H3.1). Para cerrar: instancia autorizada con worker, subir un PDF de prueba, esperar el indexado y repetir `home-context.mjs` con el caso de OCR (coincidencia, fragmento, página, permisos, apertura, cancelación). Debe quedar separado de la regresión general para que un OCR desactivado no cause fallos falsos.

### 3.2 Inventario — **validado por API**

En la empresa de pruebas (no en producción) se crearon dos activos (`H7SN-48213` / etiqueta `H7-TAG-001`, `H7SN-48219` / `H7-TAG-002`), se consultó `GET /search?sources=inventory` y se eliminaron (cleanup 200):

| Consulta | Resultado |
| --- | --- |
| Serie exacta `H7SN-48213` | solo el activo A |
| Serie parcial `H7SN-482` | A y B (ambiguo, se muestran los dos) |
| Etiqueta `H7-TAG-002` | activo B |
| Fragmento `48219` | solo B |

No se verificó el clic hasta el registro en navegador ni los permisos con un usuario sin acceso a Inventario (cubierto en general por los proveedores de H3, no con este caso).

### 3.3 Notas

El borrador real lo cubre `home-intents.mjs`: abre el bloc con el texto y no guarda nada. No se repitió con un guardado intencionado.

### 3.4 Dispositivos físicos y lectores de pantalla — **bloqueado**

No hay teléfonos ni lector de pantalla en esta sesión. No se declara ninguna prueba como realizada. El checklist está en `docs/RUNLY_HOME_2_RELEASE_CANDIDATE.md` §11.

## 4. Multiempresa y sesiones

| Caso | Estado |
| --- | --- |
| Cambio de empresa con el Home abierto | `home-validate.mjs` |
| Cambio de empresa durante una búsqueda | `home-validate.mjs` |
| Cambio de empresa con MirAI abierto en el Home | **Nuevo**: la conversación se cierra. Sin prueba automática |
| El turno de MirAI en curso al cambiar de empresa | **No se cancela**; ver H5.1 §6 |
| Cambio de empresa con Pulse visible | La caché se vacía y las claves llevan el token. Sin prueba específica |
| Cierre de sesión con búsqueda pendiente y nuevo login | `home-validate.mjs` |
| Expiración de sesión, permisos modificados, módulo desinstalado en vivo | **No probados** |
| Realtime y suscripciones | No auditado en H7 |

## 5. Consumo de IA

- Por instrumentación del navegador: `home-intents.mjs` y `home-pulse.mjs` fallan si ven una petición POST a un endpoint de IA (`/chat/mirai/*` o un mensaje de MirAI) durante inicio, cambio de vistas, Pulse, búsquedas, comandos, menciones y activación visual de MirAI sin enviar. Las suites no se volvieron a ejecutar en H7 (§2.1), así que esto se apoya en sus resultados de H2 y H5.
- Las llamadas a Groq ocurren solo tras enviar una pregunta. `home-mirai.mjs` es la única suite que envía preguntas reales (2 por ejecución, crean 2 hilos en la empresa de pruebas); es opt-in y **no se ejecutó en H7**. No se borró ningún historial.
- Las pruebas unitarias y de H5.1 usan mensajes simulados.

## 6. Rendimiento

**No se repitió la medición** (`home-measure.mjs`, medianas de 5 ejecuciones en dos perfiles) en H7: tarda varios minutos y compite con los servidores de desarrollo del usuario. Valores vigentes: los de H5 (escritorio: LCP 4992 ms, TBT 5 ms, CLS 0, 29 llamadas a la API, 1691 KB de JS; perfil medio: LCP 25052 ms, TBT 962 ms). Son tiempos de la API local contra la base remota de desarrollo, no de producción.

Cambios de H5.1 y H6 con efecto en rendimiento: +0 peticiones en Pulse sin módulos con `pulse`; hasta +3 consultas aplazadas con módulos que lo declaren; `MarkdownViewer` ya estaba en el paquete de Ayuda y Contactos, y solo se carga con el chat. LCP móvil sigue condicionado por el arranque general de Runly (H0): problema independiente, no abordado.

## 7. Validación visual final

Hecho en H7: tabla de MirAI a 390 px y Pulse a 320 px (Chromium emulado); `home-validate.mjs` guarda capturas de tema y de empresa. **No se hizo** la matriz de 8 anchos × claro/oscuro × todos los casos pedidos; las capturas de 1440, 390 y 320 de H3.1 y H5 siguen siendo la evidencia de esos anchos. Ausencias verificadas solo en los casos probados: sin desbordamiento horizontal, sin errores de página.

## 8. Defectos y observaciones

| # | Observación | Estado |
| --- | --- | --- |
| 1 | La × de Pulse podía quedar bajo el botón de Chat a 320 px | Corregido (H5.1) |
| 2 | Tablas de MirAI como texto plano | Corregido (H5.1) |
| 3 | Texto perdido al fallar un envío a MirAI | Corregido (H5.1) |
| 4 | `mirai-service.js` en 1000 líneas | Sin tocar; el siguiente cambio debe extraer antes de añadir |
| 5 | Cancelar un turno al cambiar de empresa | Abierto (necesita empresa explícita en el SDK) |
| 6 | La suite `home-context.mjs` marca 17/18 por el OCR desactivado | Abierto (§3.1) |
| 7 | Prosa de MirAI con `**negrita**` o enlaces Markdown fuera de tablas | Abierto, decisión consciente (H5.1 §2) |
