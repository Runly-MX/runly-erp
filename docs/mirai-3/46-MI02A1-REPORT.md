# MI02-A1 — Cierre verificado del descubrimiento empresarial

19 de diciembre de 2026. **MI02-A1 COMPLETA. APTO PARA MI02-A2 CON CONDICIONES.** Este cierre corresponde a la capa de contratos y descubrimiento. Las implementaciones posteriores que ya están en el historial tienen sus propios informes y criterios de salida. El candidato MI01 sigue siendo `aac3b1086c03dd3bbbefd96e5bc6c4c96a26b66a`. La revisión partió de `84599280ddc28f878d8d07c450c0da7d0a6786b6`.

La revisión detectó dos divergencias. La descripción Home ofrecía un parámetro textual `query`, mientras el motor ejecuta planes `runly.query/v1`. También anunciaba ResultSets persistentes para las ocho fuentes, aunque el motor solo admitía tres. El descriptor ahora se deriva del plan y de las declaraciones de cada fuente. El catálogo y el ejecutor comparten la regla de retención. La regresión comprueba filtros cerrados, dimensiones, paginación, eliminación de campos de identidad y ausencia de acciones de conjuntos para Flota.

## Respuestas ejecutivas

| # | Pregunta | Resultado sobre código actual |
|---|---|---|
| 1 | Módulos | 29 manifiestos oficiales. Los módulos instalados y los RME3 privados dependen de cada instancia. |
| 2 | Módulos con capacidades | 22 módulos en la proyección universal auditada. Existen herramientas propias de MirAI y proveedores de búsqueda fuera de esa proyección. |
| 3 | Herramientas MCP | 74 nombres de protocolo y 441 combinaciones herramienta/operación/modo. |
| 4 | Capacidades universales | 336 identidades distintas, 328 en MCP y 8 fuentes Home. Una propuesta y su confirmación comparten identidad empresarial. |
| 5 | Lectura | 237 entradas clasificadas como lectura de negocio, con rutas que pueden materializar estado técnico temporal en los servicios existentes. |
| 6 | Preparación | 99 acciones de modificación con preparación y aprobación humana en MCP. |
| 7 | Lotes | Cero capacidades del catálogo universal anuncian `batchSupport`. Hay operaciones MCP especializadas y un flujo posterior MI02-D con contratos y guardas propios. |
| 8 | MirAI | 17 módulos en el registro original, con 75 herramientas y 43 acciones declaradas. La proyección común ofrece 237 candidatos estáticos de lectura. El runner posterior aplica bandera, módulos permitidos, ejecutor, permisos y exclusiones del piloto. |
| 9 | Home | Ocho fuentes base en seis módulos. Retención persistente para activos de Inventario, órdenes y facturas de Compras. |
| 10 | Reuso MCP | 210 contratos con función de lectura, sujetos al filtro del runner y guardas de dominio. Otros 19 tienen runtime de inteligencia y necesitan un adaptador explícito para cada superficie. |
| 11 | Descubrimiento común | El registro existente ofrece dominios, búsqueda, descripción, esquema individual, capacidades relacionadas y compatibilidad con ResultSets. |
| 12 | Tokens por operación | 451 tokens estimados para las tres definiciones iniciales. En el fixture, 1 110 para los tres resultados de descubrimiento y 627 cuando se conoce el dominio. |
| 13 | Escala | 500 y 1 000 capacidades conservan el presupuesto inicial. p95 de búsqueda indexada de 0,979 y 1,228 ms en memoria. |
| 14 | Permisos | Identidad autenticada, membresía activa, empresa, rol, grants, módulos habilitados, superficie y política del consumidor. Los servicios resuelven áreas, filas y campos al ejecutar. |
| 15 | Revocación | Permiso, módulo o membresía revocados dejan de aparecer en la siguiente solicitud. La memoización vive dentro de la solicitud autorizada. |
| 16 | ResultSets | Compatibilidad por módulo y entidad, disponibilidad, expiración y cobertura. El servicio dueño revalida antes de leer o seleccionar y conserva sus revisiones y límites. |
| 17 | Campos personalizados | Definición `InvCustomField` de empresa, con tipo, opciones JSON, categorías, requerido y bajo demanda. `InvCustomFieldValue` mantiene un valor por activo y campo. Catálogo y escritura tienen guardas separadas. |
| 18 | Necesidades Aeropuerto | Aclarar campo, opción o asociación real, verificar que exista en la empresa y si corresponde agregar o reemplazar. Inventario no define un tipo nativo `group`. La asignación necesita selección estable, permisos de área y aprobación del flujo aplicable. |
| 19 | Compra desde documento | Ya hay contratos MCP de propuesta desde fuente y asociación a un documento existente. El recorrido combinado exige extracción con procedencia, resolución de líneas y relaciones, validación humana y comprobación de la ejecución conjunta. |
| 20 | Prioridades | Inventario, Compras, Flota, Proyectos, Archivos y Contactos. Coinciden con los dominios del piloto posterior. |
| 21 | Rendimiento | El índice reduce verificaciones de permisos para búsquedas selectivas. Dominios completos todavía recorren el catálogo permitido. Un esquema real de Inventario cuesta más que un esquema sintético. |
| 22 | Coordinación MCP | Identidades, clasificación de efectos, declaraciones de entidad y compatibilidad por superficie. El listado público, parámetros, respuestas, OAuth, propuestas e idempotencia se conservan. |

## Evidencia y condiciones

- [Especificación y descubrimiento](35-MI02A1-CAPABILITY-DISCOVERY.md), [inventario histórico y campos personalizados](36-MI02A1-CLOSURE-REPORT.md) y [clasificación de entidades](38-MI02A1-FINAL-CLOSURE.md). Este informe sustituye sus veredictos de SQL pendiente.
- [Matriz actual por capacidad](evidence/mi02a1-parity-matrix-current.csv), [resumen y entidades](evidence/mi02a1-entity-coverage-current.json) y [exactitud](evidence/mi02a1-accuracy-current.json). Entre 31 positivos, top 1 de 90 % y top 3 de 100 %. Cuatro negativos rechazados y dos ambigüedades detectadas. La muestra fue creada para el catálogo y no mide comprensión general.
- [Autorización PostgreSQL](37-MI02A1-PG-LAB.md) y [evidencia actual](evidence/mi02a1-postgres-current.json). PostgreSQL 18.6, 355 migraciones, 11 consultas para la primera solicitud, cero adicionales en la misma solicitud y 41 consultas en cuatro solicitudes concurrentes. La prueba usa membresías, permisos, roles y módulos reales en SQL. El contexto de identidad es sintético y los servicios externos de Supabase quedan fuera del laboratorio.
- [Rendimiento y tamaño](47-MI02A1-PERFORMANCE.md). La medición de SQL de descubrimiento es independiente de los tiempos de ResultSet de MI01-E.
- Ocho contratos conservan entidad pendiente y requieren confirmación de los dueños de dominio. La integración declarativa RME3 completa queda en MI12. Home ya dispone de `homeQueries` verificadas contra metadata y columnas. Un módulo nuevo declara entidad y operaciones en su contrato fuente y se adapta al registro existente con permiso, guardas de ejecución y superficie explícitos.
- Próximo lote de A1 recomendado para A2 y ya representado por trabajo posterior del repositorio: integrar lecturas de los seis dominios, aplicar política por empresa, acotar páginas a cinco y certificar cada lectura antes de habilitarla. Los escenarios originales se evalúan por capacidad disponible, no por culminación de todos sus pasos.

## Diez recorridos empresariales

| Escenario | Capacidad que se puede descubrir si hay permiso | Dependencia o límite |
|---|---|---|
| Contar switches | Inventario Home y búsqueda profunda de activos | A3 comprobó conteo contra SQL de laboratorio. |
| Computadoras de agosto y noviembre | Inventario Home, filtros y dimensión mensual | Interpretar dos periodos disjuntos y el ámbito personal con MI03. |
| Vehículos con mantenimiento pendiente | Flota, vehículos y reportes | «Pendiente» requiere regla empresarial y validación con datos previstos. |
| Mis tareas pendientes | Proyectos, listado de tareas | A3 comprobó `yo`. El estado pendiente sigue siendo un filtro específico. |
| Compras de este mes | Órdenes y facturas Home | Contrato de periodo disponible. La presencia del candidato no verifica un total real. |
| Comprobar existencia de factura | Búsqueda de facturas en Compras | La extracción desde el documento y el cotejo de sus datos requieren su propio recorrido. |
| Series que existen | Búsqueda profunda de Inventario | Separar coincidencia exacta de parcial y comprobar cobertura del lote. |
| Fotografías con series | Evidencia de Inventario y contenido/OCR de Archivos | Los permisos del archivo y la procedencia por imagen se resuelven en el servicio. El cruce exhaustivo sigue sujeto a MI04. |
| Asignar Necesidades Aeropuerto | Metadatos de campo y opciones de Inventario | Falta resolver el significado de «grupo» y usar un contrato de asignación autorizado sobre una selección estable. |
| Crear y relacionar orden | Propuesta MCP desde fuente y asociación a documento existente | Requiere aprobación por el flujo vigente. La composición de ambas acciones queda pendiente de un recorrido propio. |

Los cambios de esta revisión están en las declaraciones Home, el catálogo universal, las pruebas de descubrimiento y los generadores A1. Las dos iteraciones útiles y un arranque abortado del laboratorio usaron un contenedor PostgreSQL cada vez, sin API, imágenes nuevas, redes propias ni volúmenes. Se verificaron cero recursos del laboratorio al final. La base final medía 35 722 943 bytes antes de retirarla. El espacio libre observado pasó de C 388 387 155 968 y D 325 219 536 896 bytes a C 388 320 264 192 y D 325 219 516 416 bytes tras los laboratorios. Las diferencias incluyen actividad compartida. Se conservan scripts e informes reproducibles en Git.

La regresión dirigida con Node cubrió MCP, Chat, Home Query, conversaciones Home, ResultSets, IA y SDK. De 1 081 pruebas, 1 076 pasaron y cinco se omitieron por condiciones de sus suites. PostgreSQL se ejecutó por separado. Pasaron ESLint dirigido, empresa activa, política UUID, propiedad de esquemas Supabase, privacidad y Gitleaks. La certificación de producción y los criterios posteriores a A1 conservan su propio alcance.
