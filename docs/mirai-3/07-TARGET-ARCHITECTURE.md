# Arquitectura objetivo

MI01-D implementa la capa administrativa de diagnóstico/configuración/actividad con contratos sanitizados y guardado revisado, sobre runtime/ledger existentes. [Contrato D](22-MI01D-SPEC.md). No convierte metadata de operación o ResultSet en autorización de CRUD ni inicia MI02.

MI01-C implementó el [contrato mínimo de ResultSets](19-MI01C-SPEC.md): IDs/revisiones persistentes en PostgreSQL core, selección estable, parent/derived, paginación y recuperación determinista. No son copias históricas de filas ni un ejecutor de escrituras. El [resultado C](20-MI01C-REPORT.md) separa pruebas reales por capa de certificación de instancia pendiente; las propuestas siguientes mantienen su alcance futuro.

**HIPÓTESIS / propuesta**, sin implementación de producción en MI00. El punto de partida es el registro universal existente y sus servicios; no se propone reemplazar ORM, búsqueda, OCR ni MCP.

```mermaid
flowchart TB
  A[Home / MirAI / MCP / Automatizaciones / RME3] --> B[Adaptadores de identidad y consentimiento]
  B --> C[Registro compartido de capacidades autorizadas]
  C --> D[Resolver intención y términos empresariales]
  D --> E[Plan tipado y validación de permisos y costo]
  E --> F[Ejecutor determinista con cancelación]
  E --> G[Router IA solo para lo necesario]
  F --> H[Servicios de módulos + búsqueda + documentos + conciliación]
  G --> F
  H --> I[Workspace de handles y evidencias]
  I --> J[Resultado estructurado y exportadores existentes]
  J --> A
```

## Contratos propuestos

1. `CapabilityDescriptor/v1`: id estable/hash, módulo, operación, tipos de entrada/salida, entidades/relaciones, permiso/alcance, efectos, aprobación, límites/paginación y adjuntos. Extender lo ya registrado en `capability-registry.js`. La descripción no lleva handlers, secretos, SQL ni URLs libres.
2. `ExecutionContext/v1`: empresa/perfil/membresía/áreas de servidor, versión de autorización, origen, sesión, política, señal y deadline. Sesión interna no fabrica un grant OAuth: cada frontera valida su identidad y llama un guard común que conserva controles del servicio.
3. `Plan/v1`: pasos con capabilityId/contractHash, entradas literales o referencias previas, dependencias, intención read/analyze/propose/write, presupuesto y salida esperada. Ningún paso permite SQL, Prisma, shell, JS ni endpoint arbitrario. Validación cerrada antes de ejecutar.
4. `ResultHandle/v1`: owner/company/session, scope fingerprint, revisión de fuentes, schema, total/paginación, hash de consulta, provenance, estado partial/complete/expired/revoked, cobertura y TTL. Usar store existente donde ajuste; durabilidad adicional requiere diseño y migración posterior autorizada.
5. `Evidence/v1`: archivo/registro, unidad/página/hoja/celda, fuente digital/OCR/code, valor crudo, regla de normalización, tipo de coincidencia, confianza y revisión/hash. Aproximado nunca se convierte en exacto por redacción de un modelo.
6. `OperationOutcome/v1`: bloques útiles, handles, warnings, missingCapabilities, coverage, usage (estimada/reportada), stopReason y nextCursor. Nunca sustituir todos los datos por “haz una pregunta más corta”.

## Contexto conversacional

Memoria actual v2 se conserva como historial y puente de recetas. Ampliar la selección activa hacia handles, filtros ya resueltos y revisiones; referencias pequeñas entran al modelo, filas permanecen en servidor. “De esos” aplica intersección al conjunto identificado; se comunica si se consulta el snapshot o datos actuales. Con dos conjuntos plausibles, pedir elección. No reconstruir relaciones desde texto libre de una respuesta anterior.

Caducidad, cambio de empresa, revocación, archivo cambiado o sesión cerrada invalidan handles. Releer y reexportar reautorizan archivo/registro y todas las dependencias. Caché debe incluir empresa, identidad/áreas, revisión y política; nunca solo texto de consulta.

## Planificador acotado

Primero consulta exacta, luego descubrimiento de capacidades, extracción/búsqueda/conciliación determinista y al final modelo si aporta interpretación. El modelo propone un plan, el backend lo verifica y ejecuta. Paralelizar únicamente lecturas independientes con límite de concurrencia; el loop actual ejecuta secuencialmente las herramientas de una ronda.

Límites iniciales propuestos para validar, no establecidos: hasta cinco rondas generativas, máximo 12 pasos de lectura y 3 lecturas concurrentes, deadline 90 s para turno interactivo; trabajos mayores continúan como job con cursor. Mantener presupuestos de costo por operación y mensual, más reserva para resumen o respuesta determinista final. Cancelar antes del siguiente paso y propagar signal; una escritura confirmada nunca se repite porque falló redactar la respuesta.

No usar una única cifra de tokens como presupuesto de todos los recursos. La admisión debe considerar ventana del modelo efectivo, herramientas realmente enviadas, entrada repetida, salida reservada, TPM/rate, costo restante, tiempo y política. Ajustar la propuesta con métricas antes de fijar los límites.

## Seguridad transversal

| Evento | Regla objetivo / base reutilizable |
|---|---|
| Cambio de empresa | Cancelar trabajos del contexto anterior y cerrar handles; ALS y tenant middleware existentes |
| Revocación durante operación | Reautorizar antes de divulgar resultado/exportar/commit; reutilizar access/fingerprint/guards |
| Archivo sin permiso | Respuesta indistinguible de ausente; no mostrar contenido ni tamaño/count de ocultos |
| Documento con instrucciones | Datos no confiables con procedencia; nunca autoriza ni modifica plan/permiso; controles del servidor aunque el modelo obedezca el ataque |
| Propuesta de escritura | prepare con preview preciso, expiración, aprobación de usuario, idempotencia y revalidación; mecanismo MCP/proposals existente |
| Caducidad temporal | TTL y release idempotente; invalidar dependencias; conservar solo auditoría sin contenido |
| Proveedor externo | Data class debe reflejar documentos/finanzas/imágenes reales, no etiquetar todo como business por comodidad |
| Logs | IDs técnicos, tamaños, motivo de parada, proveedor/costo; sin texto de consulta, series, contenido, secretos ni URLs firmadas |
| Dinero agotado | Mantener lecturas deterministas/local permitidas; no relajar privacidad ni consumir otro ámbito de credenciales |

**CONFIRMADA EN CÓDIGO**: hoy Home usa task mirai_chat de dataClass business incluso cuando herramientas incorporan texto documental. **HIPÓTESIS de riesgo**: una política `documents:local` distinta de `business:external` podría no proteger adecuadamente ese texto al introducirlo en mensajes del chat. Requiere prueba dirigida de propagación de clases en MI01/MI02 antes de enviar documentos privados. No se probó fuga real ni se enviaron datos a proveedores.

## Conservar, ampliar, sustituir

- Conservar query plan cerrado, scopes Inventario, catálogo por permisos, parsers aislados, OCR/media local, índice PostgreSQL, normalize/raw values, reservas monetarias, SSE/cancelación, propuestas y exports.
- Ampliar registro neutral, ejecución autorizada, vocabulario/aliases por entidad, contexto de conjuntos, catálogo documental, cobertura/reanudación y exportación de handles.
- Sustituir de forma justificada solo el recorte total de resultados grandes y la heurística de candidatos usada como si identificara series. Mantener ambos como compatibilidad temporal mientras se prueba el contrato nuevo.
- No hay evidencia para sustituir PostgreSQL, Prisma, Hono, MCP, el worker ni toda la experiencia Home.

## Contratos empresariales aprobados 2026-12-13

[ResultSet y ejecución empresarial](16-ENTERPRISE-JOURNEYS.md) amplía los contratos propuestos: consultas dinámicas, resultados de lectura, selección estable, snapshot autorizado y propuesta son objetos distintos. La IA interpreta/planifica; Runly autoriza/ejecuta/verifica. Ningún identificador de conjunto concede permiso. Las clases conocidas de privacidad ya se propagan desde MI01-A; el riesgo histórico arriba queda acotado por esa implementación y por sus limitaciones de procedencia documentadas.
