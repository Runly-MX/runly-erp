# RUNLY MIRAI 3.0 — Enterprise Intelligence

19 de diciembre de 2026. MI02-A1 cerró el descubrimiento autorizado, corrigió los esquemas Home y verificó aislamiento y revocación en PostgreSQL. [Informe actualizado](46-MI02A1-REPORT.md) y [medición](47-MI02A1-PERFORMANCE.md). Los informes posteriores conservan sus propios veredictos.

Actualización MI01-E, 2026-12-13: integración y correcciones locales, con certificación y piloto sujetos a condiciones operativas. Leer [certificación](26-MI01E-CERTIFICATION.md), [matriz](27-MI01E-INTEGRATION-MATRIX.md), [rendimiento](28-MI01E-PERFORMANCE.md), [seguridad](29-MI01E-SECURITY.md), [hallazgos](30-MI01E-FINDINGS.md), [candidato](31-MI01-RELEASE-CANDIDATE.md), [piloto](32-MI01-PILOT-CHECKLIST.md) e [informe ejecutivo](33-MI01E-EXECUTIVE-REPORT.md). Los cierres anteriores conservan su alcance histórico. No se inició MI02 ni se publicó o desplegó una versión.

Actualización 2026-12-13: **MI01-D implementada localmente; APTO PARA MI01-E CON CONDICIONES**. [Administración/contrato](22-MI01D-SPEC.md), [configuración y permisos](23-MI01D-CONFIGURATION.md), [informe](24-MI01D-REPORT.md), [pruebas](25-MI01D-TEST-MATRIX.md). MI01 completa, MI02 y MI08 siguen pendientes; la limpieza administrativa bloqueada se informa por separado.

Actualización 2026-12-13: **MI01-C implementada localmente; APTO PARA MI01-D CON CONDICIONES**. [ResultSet/persistencia/autorización](19-MI01C-SPEC.md), [informe C](20-MI01C-REPORT.md), [aceptación y límites](21-MI01C-TEST-MATRIX.md). MI00/A/B permanecen completadas. No se declaran MI01, MI02 ni MI08 completas; los cierres siguientes son históricos.

Actualización 2026-12-13: **MI01-B implementada localmente; APTO PARA MI01-C CON CONDICIONES**. [Contrato y recuperación](15-MI01B-SPEC.md), [alcance empresarial ampliado](16-ENTERPRISE-JOURNEYS.md), [informe](17-MI01B-REPORT.md) y [matriz de pruebas](18-MI01B-TEST-MATRIX.md). MI00/MI01-A permanecen completadas; MI01 completa y fases posteriores siguen pendientes. Los cierres anteriores conservan su fecha y alcance histórico.

Actualización 2026-12-12: **MI01-A implementada localmente; APTO PARA MI01-B CON CONDICIONES**. [Especificación](13-MI01A-SPEC.md) y [resultado de implementación](14-MI01A-REPORT.md). MI01 no se declara completa. El resto de este programa conserva la fotografía histórica y el alcance de MI00.

MI00: auditoría y arquitectura objetivo. Fecha: 2026-12-12 (México). Base inspeccionada: `d3ee3caa4e0b48d99e277e1e7957981988958642`, rama `main`.

Estado: **APTO PARA MI01 CON CONDICIONES**. La implementación de producción de MI01–MI14 no forma parte de esta entrega.

La evidencia demuestra un producto con consultas deterministas, conversaciones persistentes, OCR, búsqueda y proveedores intercambiables. Sus superficies siguen contratos distintos: una capacidad existente en MCP no queda automáticamente disponible en Home o MirAI. Los límites de contexto previos al router y la selección incompleta de herramientas explican parte importante de los problemas reportados. La disponibilidad real de servicios, permisos, saldos y configuración SQL requiere una verificación operativa separada.

## Navegación y continuidad

| Documento | Propósito |
|---|---|
| [01](01-CURRENT-ARCHITECTURE.md) | Rutas actuales y ocho recorridos Mermaid |
| [02](02-AUDIT-FINDINGS.md) | Hallazgos, prioridades, línea base lingüística |
| [03](03-AI-ROUTING.md) | Proveedores, configuración, fallos y límites |
| [04](04-CAPABILITY-MATRIX.md) | Cobertura por módulo y matriz de 309 filas |
| [05](05-DOCUMENT-INTELLIGENCE.md) | Documentos, factura privada, formatos |
| [06](06-SEARCH-AND-RECONCILIATION.md) | Búsqueda y conciliación masiva existente |
| [07](07-TARGET-ARCHITECTURE.md) | Contratos objetivo y seguridad |
| [08](08-ROADMAP.md) | MI01–MI14, dependencias y gates |
| [09](09-ACCEPTANCE-TESTS.md) | Reproducción, alcance de pruebas y pendientes |
| [10](10-DECISION-LOG.md) | Decisiones técnicas y pendientes del propietario |
| [11](11-PROGRESS.md) | Entrega, recursos y siguiente sesión |
| [Informe ejecutivo](12-EXECUTIVE-REPORT.md) | Resultado de MI00 y arranque concreto de MI01 |
| [13 — MI01-A](13-MI01A-SPEC.md) | Contrato implementado de admisión, contabilidad e interrupciones |
| [14 — Resultado MI01-A](14-MI01A-REPORT.md) | Pruebas, mediciones, compatibilidad y condiciones para MI01-B |

## Método y fuerza de la evidencia

Toda afirmación factual de esta carpeta usa una de estas categorías, indicada por fila o por sección:

- **CONFIRMADA EN CÓDIGO**: ruta inspeccionada y enlazada; no prueba activación en una instancia.
- **REPRODUCIDA EN LABORATORIO**: funciones reales invocadas en Node con datos sintéticos o `fetch` simulado, sin servicios nuevos. No equivale a una prueba integrada de despliegue.
- **CONFIRMADA EN CONFIGURACIÓN EFECTIVA**: solo observaciones efectivamente leídas; el inventario local acredita presencia de variables, no carga del proceso ni configuración en SQL.
- **HIPÓTESIS**: explicación o propuesta que requiere validación adicional.
- **PENDIENTE DE VERIFICACIÓN**: se conoce el requisito, falta recurso/entorno/evidencia.

El grafo MCP fue la primera vía de descubrimiento. Ya existía índice del repositorio; devolvió el registro MCP pero no los archivos recientes del router/Home, y `trace_path(createCapabilityRegistry)` no devolvió llamadores a pesar del cableado real. Se recurrió a fuentes y búsquedas acotadas. El inventario de código y sus hashes está en [evidencia de fuentes](evidence/sources.md); detecta deriva entre sesiones.

No se consultaron proveedores ni sus catálogos externos. Precios, modelos y contextos descritos son declaraciones del código, sin certificación comercial vigente. No se gastaron créditos, migraron bases, modificaron configuraciones ni ejecutaron acciones empresariales.

## Criterios para continuar

MI01 puede comenzar por pruebas y cambios locales del router. Antes de habilitarlo en una instancia: coordinar la reserva activa de MCP/intelligence; capturar configuración SQL efectiva y política de privacidad; probar preservación de resultados, cancelación y aislamiento; aprobar expresamente cualquier envío de la factura real a un proveedor externo. El presupuesto deseado de USD 5–10 se mantiene como requisito configurable, no se ha cambiado ningún presupuesto.

Recursos privados: el original de referencia quedó en su ubicación inicial; Git contiene únicamente métricas agregadas. No conservar texto, series, RFC ni rutas personales en las siguientes evidencias.

## Ampliación estratégica 2026-12-13

El alcance vigente es el agente empresarial de consulta, investigación, planificación y ejecución autorizada. Véanse [journeys A–E, ResultSet y roadmap ampliado](16-ENTERPRISE-JOURNEYS.md). MI00 y MI01-A permanecen completadas. Esta sesión implementa exclusivamente MI01-B; las nuevas fases son planificación documental.
