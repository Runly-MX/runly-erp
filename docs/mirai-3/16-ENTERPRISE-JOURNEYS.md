# Alcance empresarial aprobado

Fecha: 2026-12-13. Decisión del propietario: MirAI evoluciona hacia consulta, investigación, planificación y ejecución conversacional desde Home. Este documento es aceptación futura; MI01-B no implementa CRUD nuevo.

La IA interpreta y planifica. Runly valida, autoriza, ejecuta y verifica. Cada capacidad declara soporte, permisos, restricciones, validación, efectos y semántica. El catálogo puede expresar create/read/update/delete, bulk create/update/delete, archive/restore, link/unlink y acciones de negocio, además de campos personalizados, configuraciones autorizadas, relaciones, documentos, conciliación, reportes, jobs, recuperación y reversión viable. Ningún módulo está obligado a soportarlo todo. No hay SQL, Prisma, shell, credenciales ni endpoints libres para el modelo.

## Journeys de aceptación

| ID / solicitud | Resultado y oráculo de aceptación | Fases responsables |
|---|---|---|
| A: «¿Cuáles son los inventarios de computadoras que realicé en agosto y noviembre?» | Resolver usuario actual, empresa, permisos, categoría, año, periodos discontinuos y zona empresarial. Aclarar si realizar significa conteo físico, crear registro o asignación. Devolver registros, conteos, agrupaciones y referencias; no confundir esos significados | MI02–MI03 |
| B: «Dame los inventarios registrados esta semana» → «A todos estos inventarios asígnales un campo personalizado de tipo grupo con el valor Necesidades Aeropuerto» | Conservar conjunto exacto. Descubrir campo/opción existentes; diferenciar asignar, crear campo y crear opción. Resolver ambigüedad, permisos, cantidad, valores existentes y agregar/reemplazar/conservar. Preview con diferencias, confirmación del lote, ejecución, verificación, historial y reversión viable | MI01-C, MI02-D, MI03 |
| C: factura → «Valida cuáles registros existen en el módulo seleccionado» → «Actualiza el campo X de todos los registros encontrados» | Separar exactos, ambiguos, ausentes y duplicados con evidencia; seleccionar conjunto autorizado; lectura y escritura tienen permisos distintos; ninguna coincidencia ambigua se confirma automáticamente | MI02-C/D, MI04, MI06 |
| D: orden de compra PDF → crear en Compras y relacionar inventarios por serie/modelo/fechas | Identificar proveedor, folio, fechas y partidas; validar cantidades/importes y duplicados. Consultar inventarios por lotes, separar exactos y ambiguos, propuesta consolidada, creación por flujo de negocio, relaciones confirmadas, idempotencia, resultados parciales y compensaciones. Modelo o fecha por sí solos no confirman una relación | MI04, MI06, MI07 |
| E: consultar 100/1,000/10,000 o más registros | Operaciones estructuradas de backend; modelo recibe totales, agregados, resúmenes, muestras acotadas, evidencias y IDs de conjuntos. Cero llamadas por registro y ninguna copia de la base completa al contexto | MI02-D, MI05–MI08 |

Primer objetivo funcional al terminar MI03: A y B, consulta personal/temporal de inventarios, continuación, selección y actualización masiva confirmada de campos personalizados. Segundo objetivo al terminar MI07: D, compra desde PDF y relaciones de inventarios mediante propuesta verificable. Son gates futuros, no capacidades acreditadas por mocks de routing.

## ResultSet conceptual, progresivo desde MI01-C

`ResultSet/v1`: identificador opaco; empresa, usuario, conversación, módulo y entidad; consulta de origen, filtros y selección; conteo y referencias autorizadas; procedencia/cobertura; creación y expiración; versiones de registros; acciones disponibles, revocación, paginación y revalidación de permisos. Sin payload privado en telemetría ni un ID que constituya autorización.

| Objeto | Semántica |
|---|---|
| Consulta dinámica | Definición que puede devolver filas diferentes en cada ejecución |
| Resultado de lectura | Lo observado con fecha, cobertura y procedencia; no promete estabilidad |
| Selección estable de modificación | IDs exactos revisados y aprobados; no ampliar al reejecutar consulta |
| Snapshot autorizado | Datos/revisiones de una lectura limitada, sujeto a TTL y revocación |
| Propuesta de escritura | Selección, parámetros, diferencias, versiones, aprobador, expiración e idempotencia vinculados |

«Todos estos» usa la selección aprobada. Reejecutar una consulta solo produce un conjunto nuevo que requiere nueva revisión. Antes de cada página, exportación y commit: identidad, empresa, permisos por registro/campo/área y dependencias. Revocación invalida acceso; cambio de empresa invalida el conjunto. Versiones/hash de origen y control optimista detectan registros obsoletos; rechazar conflicto o presentar nueva propuesta, nunca sobrescribir silenciosamente. Para lotes parcialmente ejecutados: checkpoints, resultados por ítem, idempotencia y compensaciones explícitas; revertir requiere permiso, viabilidad técnica y nueva validación de conflictos. No se crean tablas ni stores en MI01-B.

## Roadmap normativo ampliado

Esta tabla sustituye el desglose previo; las explicaciones históricas de 08 siguen como contexto. MI13 se aplica transversalmente desde el primer paso.

| Fase | Dependencias | Criterio de salida / pruebas |
|---|---|---|
| MI00 auditoría | Repositorio | Completada; evidencia histórica conservada |
| MI01-A admisión/ledger/stop | MI00 | Completada; 362 pruebas locales documentadas |
| MI01-B routing adaptativo y recuperación | MI01-A | Capacidades, selección anticipada, límites de origen explícito, recovery sin fuga/duplicación; matriz simulada y regresión |
| MI01-C resultados y ResultSet mínimo | B | Tarjetas/selecciones estables, TTL/ACL/paginación, pruebas de revocación y «todos estos» |
| MI01-D administración/diagnóstico de modelos | B | Capacidades conocidas/desconocidas, pins, descartes y migración visibles sin secretos |
| MI01-E certificación integral de routing | B/C/D | UI/API/runtime/políticas/costos en entorno coordinado; cancelación, fallos y concurrencia |
| MI02-A registro universal Home/MirAI/MCP | MI01, coordinación MCP | Descriptor compartido, paridad y aislamiento; reutilizar registro existente |
| MI02-B CRUD y operaciones empresariales | A | Contratos de operaciones/efectos/validación con soporte explícito por módulo |
| MI02-C autorización y ejecución segura | B | Propuestas, confirmación, idempotencia y auditoría; revocación y replay adversariales |
| MI02-D lotes/campos/opciones/esquemas | B/C, MI01-C | Descubrimiento, preview de diferencias, semántica agregar/reemplazar/conservar, lotes 100/1k/10k |
| MI03 lenguaje/tiempo/persona/continuación | MI02, MI01-C | Journey A/B completo, años/zonas/periodos y selección exacta; primer objetivo funcional |
| MI04 documentos universales | MI02-A/B | Extracción trazable y cobertura sin pérdidas, digital/escaneado/multihoja |
| MI05 búsqueda y evidencias | MI02-A, MI04 | Búsqueda transversal autorizada, ausencia vs cobertura parcial, revisiones |
| MI06 conciliación/relaciones masivas | MI04/05, ResultSet mínimo | Journey C, exactos vs ambiguos/duplicados, sin IA por fila |
| MI07-A planificador | MI02-C/D, MI05/06, contexto mínimo | DAG tipado, presupuesto y dependencias, sin código libre |
| MI07-B procesos entre módulos | A | Journey D con confirmación, idempotencia y verificación; segundo objetivo funcional al cerrar MI07 |
| MI07-C jobs/recuperación/compensación/reversión | B | Checkpoints, cancelación, reinicio y conflictos; efectos una sola vez |
| MI08 memoria avanzada | MI01-C, contratos mínimos antes de MI06/07 | Workspace durable con procedencia/revisiones, recuperación y expiración |
| MI09 multimodalidad avanzada | MI04/08 | Capacidades explícitas y consentimiento, imagen/audio sin fugas |
| MI10 reportes/archivos | MI05/06/08 | Exportar conjuntos autorizados, cobertura y fidelidad |
| MI11 interfaz conversacional operativa | MI03/07/10 | Progreso real, preview, confirmación y resultados parciales accesibles |
| MI12 RME3 declarativo | MI02/07 | Capacidad autodeclarada validada, compatibilidad y aislamiento de módulo |
| MI13 seguridad/privacidad/costos | Todas, continuo | ACL y política por frontera, reservas/conciliación, adversariales sin secretos |
| MI14 certificación empresarial | MI01-E, MI03–13 | Journeys A–E integrados, carga/recuperación/seguridad y evidencia operativa |

Ninguna fila posterior a MI01-B se implementa en esta sesión. El orden documental no concede autorización de despliegue, gasto, escritura empresarial ni migración compartida.
