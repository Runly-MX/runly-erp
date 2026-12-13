# Hallazgos y línea base

Actualización D: se resolvieron visibilidad administrativa de pins/precedencia, defaults avanzados incompletos, guardado concurrente y separación de telemetría/ledger. No se inventa disponibilidad de proveedor ni estado histórico de referencias. [Hallazgos y límites D](24-MI01D-REPORT.md), [gates E](25-MI01D-TEST-MATRIX.md). Los hallazgos anteriores conservan su fecha y alcance.

Prioridad indica orden de atención, no certificación de producción. Las referencias remiten a [fuentes con líneas y hashes](evidence/sources.md) y [diagnósticos](../../scripts/mirai-mi00/diagnostic.test.mjs).

| ID | Prioridad | Clasificación | Hallazgo y evidencia | Consecuencia / tratamiento |
|---|---|---|---|---|
| F01 | P0 | REPRODUCIDA EN LABORATORIO | `context-builder.js:createOperationBudget`, `mirai-home-turn.js:callModel`: rechazo antes del router, 12k acumulados reduced | MI01 debe separar contexto, tokens, dinero y recuperación; no subir límites indiscriminadamente |
| F02 | P0 | REPRODUCIDA EN LABORATORIO | `failureOf(413)` y contexto 400 son `invalid`; `FALLBACK_FAILURES` los excluye | Fallback no aprovecha otro modelo con ventana mayor |
| F03 | P1 | REPRODUCIDA EN LABORATORIO | Override `CHAT_MIRAI_MODEL` reduce el plan a Groq | Override explícito necesita visibilidad administrativa y migración controlada |
| F04 | P1 | REPRODUCIDA EN LABORATORIO | 229 candidatos en factura digital de seis páginas; `extractIdentifiers` no clasifica series | Cambiar la semántica de candidatos; conservar original y evidencia |
| F05 | P1 | REPRODUCIDA EN LABORATORIO | “asignados a mí” termina en `status:assigned` sin actor | Nunca dar por equivalente inventario visible y asignación personal |
| F06 | P1 | REPRODUCIDA EN LABORATORIO | Notas/empleados sin fuente Home pueden producir plan Inventario; 31 planes directos con forma/módulo incorrectos | No ejecutar si no hay evidencia suficiente de fuente; aclarar o capacidad autorizada |
| F07 | P1 | CONFIRMADA EN CÓDIGO | `HomeAttachmentWorkspace:DocumentWorkspace` monta `HomeSerialCompare` | Sesgo Inventario se origina en UX, no en extracción ni proveedor |
| F08 | P1 | CONFIRMADA EN CÓDIGO | Registro universal de capabilities ya existe en `services/intelligence`; MirAI usa otro registro | Ampliar/adaptar, no construir tercer registro independiente |
| F09 | P1 | REPRODUCIDA EN LABORATORIO | Modelo gateway custom nombrado puede carecer de visión para `mirai_vision` | Validar `needs` y ventana también en elección manual |
| F10 | P1 | REPRODUCIDA EN LABORATORIO | `clampToolResultFor` reemplaza JSON largo por nota, pierde incluso `total` | Resumen determinista y result handle, no borrado íntegro |
| F11 | P1 | CONFIRMADA EN CÓDIGO | Home lee documentos temporales mediante `temp_page`, 200 unidades; fragmentos 2,400 reduced | PDF leído completo no implica modelo con acceso completo |
| F12 | P2 | REPRODUCIDA EN LABORATORIO | Circuito Groq no excluye destino en `planRoute`, aunque runtime registra fallas | Unificar tratamiento de circuitos y overrides |
| F13 | P2 | CONFIRMADA EN CÓDIGO | Loop permite cinco llamadas de modelo y tres módulos; múltiples tools por ronda | Presupuesto de trabajo debe medir herramientas, tiempo, tokens y costo por separado |
| F14 | P2 | HIPÓTESIS | Herramientas descartadas por Context Builder reaparecen en `getTools` del Home | Comparar reporte de contexto y request real antes de corregir |
| F15 | P2 | CONFIRMADA EN CÓDIGO | Memoria conserva recetas y recibos, no snapshots de grandes resultados | “De esos” necesita identidad explícita de conjunto, revisión y caducidad |
| F16 | P2 | CONFIRMADA EN CÓDIGO | `recordRun` y algunos settle/charge fallidos se silencian | Revisar observabilidad sin datos sensibles; no interpretar telemetría como factura exacta |
| F17 | P2 | PENDIENTE DE VERIFICACIÓN | Configuración efectiva SQL, cobertura indexada, saldo y cuotas de proveedores | No declarar Groq/OpenRouter/OCR activos por presencia del código |
| F18 | P3 | HIPÓTESIS | Búsqueda semántica puede mejorar documentos con vocabulario heterogéneo | Medir recuperación lexical primero; no añadir vector DB en MI00 |
| F19 | P0 | HIPÓTESIS | Texto documental entra en mensajes de mirai_chat clasificado business, mientras política documents puede ser más estricta | Gate de propagación de clases antes de usar documentos externos; no se demostró fuga ni se envió contenido |

## Lenguaje natural: 120 expresiones

**REPRODUCIDA EN LABORATORIO**: [corpus con expectativas independientes](../../scripts/mirai-mi00/corpus.mjs), [salida completa](evidence/natural-language-baseline.json). Se usaron las ocho fuentes base reales serializadas con `vocabularyOf`; catálogo sintético Switch/Computadora/Cisco/Catalyst 9300. No hay acceso a catálogos reales de empresa ni llamadas de IA.

108 preguntas independientes y 12 continuaciones cubren inventario, flota, mantenimiento, compras, tareas, proyectos, notas, calendario, RRHH y finanzas. Incluyen acentos, plurales, errores, sinónimos, coloquialismos, filtros múltiples, agrupación, períodos, negación y referencias. Proyectos/Notas/RRHH/Finanzas son módulos con capacidades en otras superficies; se incluyen deliberadamente para medir la brecha del Home analítico.

| Métrica | Resultado | Interpretación y denominador |
|---|---|---|
| Módulo + entidad del primer plan | 79/108 = 73.1% | Coincidencia con la intención esperada; no disponibilidad real por usuario |
| Operación count/list/group | 96/108 = 88.9% | Coincide operación aunque la fuente sea errónea |
| Forma semántica especificada | 72/108 = 66.7% | Módulo, entidad, op y claves adicionales declaradas; no exactitud de respuesta |
| Resolución de filtros con oráculo explícito | 12/20 = 60% | Incluye resolver terms; una palabra sobrante invalida el caso |
| Candidatos a aclaración (proxy) | 31/108 | Empate de fuentes o ambigüedad/unmatched en catálogo sintético de Inventario; no es tasa real de UI |
| Atajo directo elegible | 71/108 | Predicción de `directQuery`, sin enviar petición |
| Forma/módulo erróneo dentro del atajo | 31/71 | No significa 31 respuestas falsas: backend puede pedir aclaración |
| Continuaciones que producen plan | 11/12 | Solo reconocimiento sintáctico; “fotografía”, “ayer”, “faltan” siguen sin resolver |
| Exactitud del resultado empresarial | PENDIENTE DE VERIFICACIÓN | Requiere dataset autorizado y verdad terreno de registros |
| Consultas innecesarias a IA | PENDIENTE DE VERIFICACIÓN | Elegibilidad del atajo no acredita llamadas efectivas ni su necesidad |
| Continuidad semántica extremo a extremo | PENDIENTE DE VERIFICACIÓN | Probar secuencia completa, no sumar planes que pasan el parser |

El corpus es un diagnóstico intencional de requisitos y carencias, no una muestra estadística representativa de producción. La suite pasa si reproduce el comportamiento observado, incluso cuando ese comportamiento es deficiente. No confundir 24 pruebas verdes con 120 expresiones correctamente comprendidas.

## Switch y catálogos

**REPRODUCIDA EN LABORATORIO**, bajo el catálogo sintético indicado:

| Término | Resolución actual |
|---|---|
| Switch / Switches | Categoría Switch, exacta tras stem plural |
| Switch de red | Resuelve Switch y deja `red` sin resolver |
| Conmutador / Conmutador de red | Sin sinónimo de Switch; unmatched |
| Cisco | Marca Cisco |
| Catalyst | Ofrece Catalyst 9300 como similar, pide aclaración |
| Catalyst 9300 | Modelo exacto |
| C9300 / 9300 | Sin alias ni equivalencia automática al modelo compuesto |

`matchTerms` busca frases de hasta cuatro palabras, admite solo un valor por dimensión y pregunta ante colisiones entre marcas/categorías/modelos/áreas. Un catálogo que incluya una categoría y una marca con el mismo nombre produce ambigüedad. La base no consulta nombres de producto para hacerlos pasar silenciosamente por marca. **PENDIENTE DE VERIFICACIÓN**: cómo están nombrados los catálogos de la empresa real y si alcanzan el tope 2,000.

**CONFIRMADA EN CÓDIGO**: el filtro administrativo de Inventario excluye bajas por defecto. “Tengo” es filler en la gramática; no añade asignación personal. Búsqueda textual y conteos usan servicios diferentes. Ausencia de un registro fuera de áreas se oculta de forma deliberada; la falta de permiso de módulo sí puede devolver 403. No debe revelarse si un identificador existe fuera del alcance.

## Backlog ejecutable

- P0/MI01: tipología context/input/operation/money/rate; fallback acotado para contexto; resultado parcial utilizable; medir request completo realmente enviado.
- P1/MI01–MI04: overrides visibles, validación de capacidades custom, interpretación de asignación personal y negación; adaptadores universales; documento neutral sin comparación automática.
- P2/MI05–MI10: cobertura por revisión/estado, result handles, continuidad de conjuntos, exportación universal, auditoría resiliente y pruebas de deriva.
- P3/tras métricas: recuperación semántica opcional, optimizaciones de cache/ranking, ampliaciones multimodales justificadas por benchmarks.

## Estado después de MI01-A (2026-12-12)

La tabla y las métricas anteriores se conservan como evidencia MI00; no se regeneran para presentar mejoras lingüísticas inexistentes.

| Hallazgo | Resultado MI01-A |
|---|---|
| F01 | Causas request_input/operation_input separadas y contador compartido de intentos; los límites se mantienen, no se promete completar todas las consultas |
| F02 | Clasificación context_window/payload_too_large corregida; el fallback nuevo queda pendiente de MI01-B |
| F09 | Admisión verifica capacidades del candidato custom antes de enviarlo; el plan puede todavía proponerlo, pero no se ejecuta si es incompatible |
| F14 | Discrepancia reproducida y corregida en Home; herramientas necesarias completas y medición del payload enviado por ronda |
| F16 | Ledger/causa/uso desconocido sin contenido en JSON existente; el almacenamiento de auditoría sigue best-effort |
| F19 | Intersección de clases conocidas con políticas de empresa, propagación por herramientas/visión e historial etiquetado; texto antiguo sin etiquetas y clasificación RME3 siguen siendo limitaciones |
| F10 / F15 | Pendientes de MI01-C/MI08; solo se garantiza conservar resultados ya disponibles ante las nuevas interrupciones |

Evidencia: [362 pruebas](evidence/mi01a-verification.json), [20 escenarios sintéticos](evidence/mi01a-profile.json) e [informe](14-MI01A-REPORT.md). No se corrigieron NLP, procesamiento documental, indexación ni conciliación en esta subfase.

## Estado después de MI01-B — 2026-12-13

Actualización C: F10/F15 se corrigen para consultas compatibles de Inventario/Compras mediante referencias persistentes, páginas y selecciones estables; se conserva la receta/recibo sin filas en historial. El recorte de herramientas/documentos no adaptados sigue pendiente y no se declara resuelto universalmente. F19 añade validación de conjunto antes de divulgar receipt, texto histórico y recuperación determinista, además del acceso de página. [Informe C](20-MI01C-REPORT.md), [matriz](21-MI01C-TEST-MATRIX.md).

F01/F02: límites estrictos con procedencia diferenciada, preferencia adaptable solo por opt-in, recuperación de contexto/capacidades conocida y acotada. F09: evaluación común de custom y rechazo de requisitos desconocidos externos; excepciones iniciales de compatibilidad local/visión explícitas. Circuito Groq ya afecta al plan. F16: diagnóstico de perfil/pin/capacidad/selección/recuperación en selection/v2, sin contenido. F19: guard de autorización y frescura antes de enviar, intersección de clases y bloqueo de expansión por historial desconocido. No se acredita clasificación retroactiva universal ni revocación productiva con caches reales.

F10/F15 siguen para MI01-C/MI08: tarjetas y transcript conservados no equivalen a ResultSets persistentes o reanudación completa. Los hallazgos lingüísticos, CRUD universal, documentos y conciliación no se declaran resueltos por routing. Evidencia: [426 pruebas](evidence/mi01b-verification.json), [31 escenarios pareados](evidence/mi01b-profile.json) e [informe B](17-MI01B-REPORT.md).
