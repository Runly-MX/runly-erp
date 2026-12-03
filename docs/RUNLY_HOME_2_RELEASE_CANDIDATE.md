# Runly Home 2.0 — Release candidate (local)

Fecha: 2026-12-03. Estado: **candidato local**. Nada de esto se ha publicado, empujado ni desplegado.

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

Última medición completa: H5 (escritorio: LCP 4992 ms, TBT 5 ms, CLS 0, 29 llamadas a la API; perfil medio: LCP 25052 ms, TBT 962 ms; API local contra BD remota de desarrollo). **No se repitió en H7.** Hasta +3 consultas aplazadas si módulos declaran `pulse`. LCP móvil condicionado por el arranque general de Runly: problema independiente.

## 8. Seguridad

- ACL, empresa y permisos siguen en el servidor (`GET /search`, `home-widgets`, navegación autorizada del manifiesto). El cliente nunca construye rutas a partir de texto escrito ni del modelo.
- Respuestas de MirAI: sin HTML, sin imágenes remotas, sin `javascript:`, enlaces externos con `noopener nofollow`, ningún enlace es una acción; los registros se abren con los chips existentes.
- Contrato de módulos: cerrado, con límites, nombres reservados (MirAI y sistema) y revalidación en ejecución; los campos de nombre sensible no se buscan.
- Cero llamadas a Groq en el flujo convencional (instrumentado en las suites del navegador).
- No auditado en H7: revisión de seguridad independiente, ni un módulo malicioso instalado por el flujo real del Hub.

## 9. Accesibilidad

Hecho (fases anteriores): combobox ARIA, foco y teclado, `aria-live` en Pulse, `prefers-reduced-motion`. **Pendiente:** VoiceOver, TalkBack, contraste medido con herramienta y navegación por teclado completa de las tablas de MirAI (el contenedor desplazable no se verificó como enfocable).

## 10. Matriz de pruebas

Ver `docs/audits/RUNLY_HOME_2_H7_CONSOLIDATION.md` §1-§5. Resumen: unitarias y de contrato pasan (568/568 en los paquetes tocados); `home-validate` 13/13; suites del navegador de H2-H5 con resultados de sus fases (`home-intents` y `home-pulse` no se re-ejecutaron tras H5.1/H6); OCR real, dispositivos físicos y lectores de pantalla **sin ejecutar**.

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
| OCR real con worker | **Bloqueado**: instancia sin worker |
| Teléfonos físicos y lectores de pantalla | **Bloqueado**: sin dispositivos en esta sesión |
| Respuestas estructuradas, eventos de ejecución y streaming de MirAI | **No implementados**; fase independiente de MirAI (H5.1 §5 y §7) |
| Cancelar el turno de MirAI al cambiar de empresa | Abierto |
| Medición de rendimiento final | No repetida |
| Matriz visual completa (8 anchos × 2 temas) | No repetida |
| `mirai-service.js` en 1000 líneas | Extraer antes de añadir lógica |
| Módulo con `homeSearch` instalado de verdad en el navegador | No probado |

## 13. Estrategia de publicación

1. Revisar y autorizar el push de los commits (sin PR, `main`).
2. Publicar `@runly/module-engine` y `@runly/module-compiler` con el contrato nuevo, sincronizar `runly-web` (`sync-help-content.mjs`) y el Hub (`sync-mcp-docs.mjs`), y actualizar el esquema de definición del Constructor del Hub si lo enumera.
3. Publicar la imagen con el flujo habitual (`pnpm docker:release`) y actualizar cada VPS (`./update-local.sh`). Esta sesión no lo hace.
4. Adopción: el Home 2.0 es el predeterminado en el cambio; el Inicio clásico sigue disponible por persona. Recomendación: primero una empresa interna y las pruebas físicas del §11; después general.
5. Actualización: sin migraciones; el cliente nuevo funciona con la API anterior salvo la validación de los bloques nuevos.

## 14. Rollback

Los commits del Home no añaden migraciones: basta volver a la imagen anterior (otras migraciones del repositorio son ajenas a esta serie). Por persona, «Inicio clásico» en el menú de preferencias. Los bloques `homeSearch` y `pulse` de un módulo se ignoran retirándolos del manifiesto; los hilos de MirAI creados por el Home son hilos normales y siguen visibles en el panel.

## 15. Commits relevantes

H3.1 `18a4b7284` · H4 `dfa4ca9c9` · H5 `3eaf4ea65` · H5.1 `aa6426116` (renderizador), `1aed260c7` (solape), `2b759f478` (chips y empresa), `0b9420bd7` (texto tras error + informe) · H6 `3625743c2` · H7: informes y este documento.

## 16. Clasificación de aptitud

**APTO CON CONDICIONES.** Condiciones de cierre antes de la publicación general: (1) QA físico del §11 en iPhone y Android; (2) OCR real en una instancia con worker; (3) re-ejecutar `home-intents`/`home-pulse`, repetir la medición de rendimiento y la matriz visual; (4) publicar el contrato en el Hub y probar un módulo con `homeSearch` instalado; (5) decidir si el cierre del turno de MirAI al cambiar de empresa justifica ampliar el SDK.
