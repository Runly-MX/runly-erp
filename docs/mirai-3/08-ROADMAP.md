# Roadmap validado contra el repositorio

19 de diciembre de 2026. MI02-A1 completa para contratos y descubrimiento autorizado. La integración de cada lectura y los controles de un piloto pertenecen a sus respectivas entregas. El orden de prioridad es Inventario, Compras, Flota, Proyectos, Archivos y Contactos. [Cierre y condiciones A1](46-MI02A1-REPORT.md).

Estado E, 2026-12-13: integración nativa con GoTrue, ERP completo y PostgreSQL; correcciones de retención Home y frescura de credenciales; build de producción y kit de piloto local. La decisión vigente y sus condiciones están en [certificación E](26-MI01E-CERTIFICATION.md) e [informe ejecutivo](33-MI01E-EXECUTIVE-REPORT.md). MI02 no se inició; el piloto exige los gates operativos del [checklist](32-MI01-PILOT-CHECKLIST.md). Las fotografías A–D siguientes son históricas.

Estado D, 2026-12-13: administración, configuración efectiva, simulación sin efectos y observabilidad implementadas localmente. **APTO PARA MI01-E CON CONDICIONES**. [Informe y certificación propuesta](24-MI01D-REPORT.md). E debe certificar identidad real, ERP integrado, concurrencia/costos/ResultSets y build/accesibilidad; no se inicia automáticamente. MI02 y MI08 avanzada permanecen fuera del alcance.

Estado C, 2026-12-13: ResultSets/persistencia mínima y selección preparatoria implementados; **APTO PARA MI01-D CON CONDICIONES**. [Contrato](19-MI01C-SPEC.md), [informe](20-MI01C-REPORT.md). Próximo MI01-D: diagnóstico/administración de modelos sin añadir CRUD ni aumentar topes. MI01-E conserva certificación integral; MI02 y memoria MI08 avanzada siguen pendientes.

Estado 2026-12-13: MI00, MI01-A y MI01-B completadas para su alcance local documentado; B queda APTO PARA MI01-C CON CONDICIONES. Próximo lote autorizado solo al solicitarse: MI01-C, ResultSet mínimo y preservación de conjuntos. El [desglose ampliado](16-ENTERPRISE-JOURNEYS.md) es normativo; las secciones antiguas conservan su carácter histórico/propuesto.

**HIPÓTESIS / planificación**: rutas previstas, no autorización de cambios futuros. Conservar nombres MI00–MI14. Seguridad MI13 es un gate continuo desde MI01, no una fase aplazada al final. Adelantar contratos mínimos de memoria MI08 antes de planificación MI07 y conciliación durable MI06; entregar ampliación completa de memoria después. No bloquear mejoras de MI01 por todo el programa.

Orden recomendado: MI01 → MI02 → MI03/MI04 → MI05 → contratos mínimos MI08 → MI06 → MI07 → MI08 completo → MI09/MI10 → MI11 → MI12 → cierre MI13 → MI14. Los `/` indican independencia conceptual, no permiso de modificar componentes concurrentemente.

Actualización 2026-12-12: MI01 se divide en A (admisión, contabilidad y causas tipadas; implementada), B (router y fallback nuevo; siguiente), C (recuperación completa y reanudación; pendiente), D (panel administrativo; pendiente). Ver [informe MI01-A](14-MI01A-REPORT.md). La entrega A no implica finalizar MI01 ni autoriza las otras subfases.

## MI00 — Auditoría y línea base

- Objetivo/alcance: rutas reales, simuladores, corpus, factura en lector real, matriz y arquitectura persistente. Exclusiones: producción, migraciones, proveedores y certificación operativa.
- Dependencias/reuso: repositorio, Node/dependencias ya instaladas, parsers y pruebas existentes. Archivos: `docs/mirai-3/**`, `scripts/mirai-mi00/**`.
- Contratos: expectativas del corpus, métricas agregadas, clasificación de evidencia.
- Riesgos/pruebas: confundir disponibilidad declarada con efectiva; suite diagnóstica y regresión dirigida.
- Aceptación: 120 expresiones reproducibles, ocho recorridos, matriz, causas de límites demostradas, pendientes explícitos. Reversión: revertir únicamente commits MI00 propios si se solicita. IA: USD 0, cero llamadas externas.

## MI01 — Router, límites y recuperación

- Objetivo/alcance: separar stop reasons, admisión basada en proveedor/capacidad, fallback contexto acotado y respuesta parcial útil. Exclusiones: reescritura NLP, OCR, nuevo planner o cambio masivo de modelos.
- Dependencias/reuso: MI00; route-plan/router/client, context-builder, usage, budget, runtime/effective. Archivos previstos: `services/ai/{ai-route-plan,ai-router,ai-client,context-builder,ai-runtime}.js`, `routes/chat/mirai-home-turn.js` y sus tests.
- Contratos: RouteDecision y OperationOutcome; preservar compatibilidad con tareas y scopes. Configurar overrides debe ser explícito y auditable.
- Riesgos: aumentar gasto/filtrar datos por fallback; perder texto parcial; cambios de política durante turno. Pruebas: 429/413/context/tools/vision, cancelación, costo incierto, mensual agotado, clases de datos, modelo custom y herramientas realmente enviadas.
- Aceptación: nunca enviar tras rechazo local sin razón tipada; un único fallback permitido de contexto cuando cabe, sin duplicar texto; tarjetas conservadas; cero regresiones de aislamiento/reserva. Reversión: flag apagado para nueva política, camino anterior compatible sin migración. IA: reducir llamadas inútiles, permitir algún fallback pagado dentro del mismo presupuesto, medir delta.

## MI02 — Registro compartido

- Objetivo/alcance: adaptar registro universal existente para Home/MirAI/MCP; guard y ejecutor interno. Exclusiones: exponer toda API o un SQL tool.
- Dependencias/reuso: MI01, coordinación con MCP; capability-registry, adapters/domain-runtime, MirAI registry y servicios de módulo. Archivos: `services/intelligence/capability-registry.js`, `mcp/{registry,domain-runtime}.js`, `routes/chat/mirai-{capability-registry,module-tools}.js`.
- Contratos: descriptor/hash/contexto de autorización/efectos/paginación. Riesgos: confundir consentimiento OAuth con sesión interna y duplicar guard.
- Pruebas/aceptación: mismas operaciones y permisos desde dos adaptadores, denegación por empresa/área/revocación, paridad de resultados; 100% del piloto con guard. Reversión: adaptador antiguo por superficie y hashes de contratos. IA: descubrimiento compacto y carga selectiva reducen tokens de tools.

## MI03 — Lenguaje y semántica empresarial

- Objetivo/alcance: entidades, alias declarados, negación, filtros personales y continuaciones; piloto Switch/Cisco/9300 y módulos no inventario. Exclusiones: inferir nombres de catálogos reales sin evidencia.
- Dependencias/reuso: MI02; grammar/textMatch, vocabularyOf, matchTerms y planes cerrados. Archivos: `lib/universal/query/grammar.js`, `home-query/inventory-terms.js`, `sources/*`, contratos de vocabulario.
- Contratos: interpretación con confianza/procedencia/aclaración, entidad y ámbito. Riesgos: falso conteo por fuente prioritaria o filtros perdidos.
- Pruebas/aceptación: corpus MI00 ampliado, exactitud por módulo y filtros con dataset; cero ejecución silenciosa de negación/personal ignoradas. Fijar metas por cohorte antes de gate, no optimizar solo media global. Reversión: reglas/aliases versionados y desactivables. IA: más consultas exactas sin modelo.

## MI04 — Inteligencia documental universal

- Objetivo/alcance: documento neutral con unidades/tablas/hojas y extracción trazable; sin comparación automática Inventario. Exclusiones: certificación fiscal y reescribir OCR.
- Dependencias/reuso: MI02; attachment readers, intelligence extraction, content temp/jobs y UI actual. Archivos: `HomeAttachmentWorkspace.jsx`, `services/{home-query/attachments,intelligence/extract-document,home-conversations/memory}.js` y adaptadores.
- Contratos: source handle, tablas con encabezados, valores crudos/revisión. Riesgos: pérdida de series/ceros/columnas y divergencia de parsers.
- Pruebas/aceptación: digital/mixto/escaneado, Excel multihoja, CSV y XML; 165 series sintéticas conservadas; original privado con etiquetas locales y sin publicar datos; estados parciales visibles. Reversión: lector anterior accesible por flag, fuentes originales intactas. IA: extracción local primero, interpretación opcional por documento/lote.

## MI05 — Búsqueda transversal y evidencia

- Objetivo/alcance: llevar búsqueda existente a capacidades internas y evidencias tipadas por foto/página/registro. Exclusiones: vector DB sin benchmark.
- Dependencias/reuso: MI02/MI04; search providers, content GIN/trigram, file-search/matching/discovery. Archivos: `services/search/*`, `services/intelligence/{file-search,matching,file-discovery}.js` y tool adapter.
- Contratos: matchType/cobertura/revisión y cursores autorizados. Riesgos: ausencia falsa por indexado parcial o fuga por snippets.
- Pruebas/aceptación: archivo revocado/cambiado, pending/disabled, exact vs approximate, cohorte recortada; cero inferencia de inexistencia con cobertura incompleta. Reversión: deshabilitar adaptador nuevo conservando índices. IA: búsqueda/candidatos deterministas, resumen mínimo opcional.

## MI06 — Conciliación masiva

- Objetivo/alcance: conjuntos de 100/1k/10k, claves/propiedades y comparaciones con procedencia. Exclusiones: una llamada por identificador y autoescritura de registros faltantes.
- Dependencias/reuso: MI04/MI05 y handle mínimo MI08; reconcileRows, store/jobs y batch Inventario. Archivos: `intelligence/{reconcile,store}.js`, runtime interno y adaptadores de Compras.
- Contratos: expected/observed handles, rules explícitas, exact/normalized/missing/incomplete/review/discrepancy. Riesgos: explosión payload/duplicados y conjuntos con revisión diferente.
- Pruebas/aceptación: límites de 3MiB/4MiB, duplicados, faltantes, propiedad distinta, cancelación/reanudación; 0 IA por elemento y coverage honesta. Reversión: jobs solo lectura cancelables; release handles sin afectar originales. IA: costo constante de interpretación, no proporcional a IDs.

## MI07 — Planificación de operaciones

- Objetivo/alcance: DAG tipado con lecturas paralelas acotadas, resultados parciales y checkpoints. Exclusiones: ejecución de código y escritura sin revisión.
- Dependencias/reuso: MI02/MI05/MI06, MI08 mínimo; loop actual, signals y capacidades. Archivos: servicio de orquestación nuevo junto a intelligence, `mirai-home-turn.js` y tools.
- Contratos: Plan/v1, deadlines, dependencies, outcomes. Riesgos: ciclos, duplicación de acciones, tools no disponibles a mitad de plan.
- Pruebas/aceptación: dependencia fallida, revocación entre pasos, cancelación, timeout, replay; bounded steps/time/cost y evidencia por resultado. Reversión: piloto read-only tras flag y fallback al loop simple. IA: menos rondas redundantes, techo explícito por plan.

## MI08 — Contexto y memoria de trabajo

- Objetivo/alcance: conjuntos/documentos/comparaciones/reportes referenciados; snapshots vs consultas actuales explícitos. Exclusiones: memoria compartida entre empresas o perfiles.
- Dependencias/reuso: mínimo después MI05, completo tras MI07; memory v2/access, conversation service, store y retrieval. Archivos: `services/home-conversations/*`, contracts validators y store.
- Contratos: ResultHandle, ContextRef, scope fingerprint y revisión/TTL. Riesgos: historiales con permisos antiguos y retención indefinida.
- Pruebas/aceptación: secuencia switches → Cisco → 9300 → sin foto → factura → exportar; cita, dos contextos ambiguos, recarga/cambio empresa/expiración; ninguna relectura no autorizada. Reversión: payload versionado y lectura compatible v2; no borrar conversaciones. IA: referencias pequeñas en lugar de reenviar tablas.

## MI09 — Multimodalidad

- Objetivo/alcance: selección entre OCR, foto reducida y originales compatibles con política. Exclusiones: envío universal de documentos a nube.
- Dependencias/reuso: MI01/MI04/MI05; media/neural, mirai-vision y catálogo. Archivos: `routes/chat/mirai-vision.js`, `ai-task-profiles.js`, catálogo y manejo de imágenes.
- Contratos: needs/document/image capabilities, data classes y coste máximo. Riesgos: modelo sin visión, retención externa y fidelidad tras reducción.
- Pruebas/aceptación: HEIC/orientación/texto ilegible, visión deshabilitada/ZDR/local, modelo custom incompatible; sin acceso exterior si política deniega. Reversión: switch por tipo/proveedor. IA: OCR local primero, visión bajo demanda y presupuesto.

## MI10 — Reportes y archivos

- Objetivo/alcance: exportar handles de resultados con evidencias a XLSX/CSV/PDF; contenido calculado por Runly. Exclusiones: inventar registros desde prosa generativa.
- Dependencias/reuso: MI05/MI06/MI08; home exports, renderReportPdf, branding, intelligence CSV/JSON. Archivos: `home-query/exports.js`, report routes y adaptador de resultados.
- Contratos: table/result/evidence blocks, revisión y fecha; tipos de celda seguros. Riesgos: fórmula inyectada, exportación de permisos revocados, falsa equivalencia entre snapshot y rerun.
- Pruebas/aceptación: ceros/seriales/fórmulas, tablas grandes, permisos actuales, hojas múltiples y evidencia clicable autorizada. Reversión: mantener formatos actuales y desactivar export de handles. IA: 0 para generar archivo a partir de datos, narrativa opcional ya generada.

## MI11 — Experiencia conversacional

- Objetivo/alcance: unificar adjuntos, consultas, progreso, errores/retomar y parciales sin pedir jerga técnica. Exclusiones: rebranding o reescritura completa del Home.
- Dependencias/reuso: MI03/MI04/MI08/MI10; compositor, cards, SSE y @runly/ui. Archivos: `app/home/*`, conversation hooks y mensajes de error.
- Contratos: eventos stage/delta/reset/done/error compatibles; stopReason comprensible. Riesgos: duplicación tras retry y adjuntos perdidos al recargar.
- Pruebas/aceptación: móvil/escritorio, teclado, cancelación, recarga, adjunto expirado y datos parciales; persona no elige proveedor/herramienta para preguntas habituales. Reversión: flag UI por instancia sin perder historial. IA: UX de aclaración evita reintentos y llamadas inútiles.

## MI12 — RME3 declarativo

- Objetivo/alcance: capacidades de consulta/acciones/archivos declaradas y descubrimiento versionado. Exclusiones: tocar schema Prisma para módulos o exponer tablas sin contrato.
- Dependencias/reuso: MI02/MI03/MI05; homeQueries, searchable, manifest.mcp, entities.actions, route-loader y metadata ORM. Archivos: `packages/module-engine` contratos, `home-query/sources/builder.js`, MCP module-actions y docs fuente developers.
- Contratos: manifiesto seguro con hash/permisos/límites, adaptadores automáticos. Riesgos: nombres de campo maliciosos, secretos declarados y módulo desinstalado.
- Pruebas/aceptación: fixture golden path, install/disable/uninstall, metadatos divergentes, campo secreto, confirmación y alcance empresa. Reversión: versión de manifiesto negociada; viejo módulo conserva contrato previo. IA: descubrimiento bajo demanda evita prompts por módulo completos.

## MI13 — Cierre de seguridad, rendimiento y costos

- Objetivo/alcance: certificar controles aplicados desde MI01 con matriz de amenazas y presupuestos. Exclusiones: esperar hasta esta fase para corregir una fuga.
- Dependencias/reuso: todas las anteriores; privacy/security gates y budgets. Archivos: tests de aislamiento/inyección/abuso, métricas sin contenido y políticas.
- Contratos: SLO y presupuestos por operación/mes/almacenamiento, auditoría sin PII. Riesgos: consumo concurrente, prompts maliciosos, fallo de logging y costos inciertos.
- Pruebas/aceptación: varias empresas/áreas/sesiones, revocación en vuelo, carreras de reserva en DB aislada, payload adversarial, cuotas y p95 medidos. Reversión: desactivar capacidades avanzadas manteniendo deterministas. IA: cero gasto sobre presupuesto; alertas por estimado/reportado/incierto.

## MI14 — Certificación y liberación

- Objetivo/alcance: recorrido empresarial integral y candidato revisable con evidencia real. Exclusiones: publicar sin autorización del propietario.
- Dependencias/reuso: gates MI13 y todas las capacidades aprobadas; infraestructura existente coordinada. Archivos: suites verticales, release checklist y manual de operación.
- Contratos: matriz de compatibilidad por módulo/proveedor/archivo y rollback. Riesgos: diferencias de instancia, catálogo o permisos reales y migraciones pendientes.
- Pruebas/aceptación: factura privada local completa, datasets autorizados, onboarding/budget off, restauración, móvil/escritorio y regresión checkpoint; ninguna prueba pendiente presentada como aprobada. Reversión: candidato anterior, flags y migraciones compatibles con backup autorizado. IA: ensayo con presupuesto aprobado; no gastar en producción sin medición.

## Desglose normativo ampliado 2026-12-13

La [tabla de fases y gates](16-ENTERPRISE-JOURNEYS.md) sustituye el desglose anterior: incorpora MI01-E, MI02-A/B/C/D y MI07-A/B/C. Conserva MI00/MI01-A completadas; exige los objetivos A/B al cerrar MI03 y D al cerrar MI07. Es ampliación documental, sin implementar fases posteriores a B.
