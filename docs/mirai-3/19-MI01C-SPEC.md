# MI01-C — Result Sets, Operational Context & Partial Result Recovery

Fecha: 2026-12-13. Contrato funcional local. Reutiliza MI01-A/B y los servicios Home Query; no incorpora CRUD empresarial, memoria semántica, proveedores, OCR ni infraestructura permanente nueva.

## Auditoría dirigida del punto de partida

Base inspeccionada `113b856da`, con MI00/A/B conservadas. Home produce números, listas paginadas, grupos/series, búsquedas, adjuntos, reconocimientos temporales y respuestas MirAI. Los mensajes guardan recetas y recibos; memoria v2 guarda plan activo y ocho contextos anteriores. `show_query_result` produce tarjetas v2 con plan, y enlaces a registros se guardan aparte. MiraiResultCard vuelve a ejecutar el plan; HomeQueryWorkspace hace lo mismo al abrir el resultado. No garantizan que «todos estos» sean los mismos IDs tras una recarga. Las fichas por ID y scopes actuales se conservan como autoridad.

Pérdidas identificadas: `clampToolResultFor` sustituye resultados grandes por una nota; historial/direct/module helpers y lectores documentales tienen recortes propios; planes reejecutados pueden cambiar la membresía; Home cancelado antes de guardar descartaba también tarjetas útiles; Chat cancelado vaciaba resultBlocks. El cambio C preserva conjuntos de consultas Home compatibles, no almacena JSON arbitrario de esas otras herramientas. B ya conserva transcript durante fallback; C añade estado empresarial independiente del proveedor.

| Alternativa | Decisión |
|---|---|
| Mensajes JSON con filas completas | Rechazada: duplicación, límites, revocación, crecimiento y privacidad |
| Memoria de conversación | Reutilizar para referencias/planes; no meter miles de IDs ni copias allí |
| Cache de proceso | Insuficiente para reapertura/reinicio |
| Store intelligence/MCP | Sus grants, cuotas y contratos de transporte son distintos; no fabricar un grant Home ni modificar su implementación |
| Tabla core `mcp_state` | Elegida como almacenamiento durable genérico existente, kinds propios y límites; RLS/backend existente, Prisma core válido |
| Tablas nuevas header/items | Posible evolución para mayores volúmenes/índices; no necesarias para este límite y esta fase |
| Redis/vector DB/nuevo servidor | No justificadas |

## Arquitectura

```mermaid
flowchart TD
  A[Consulta Home / show_query_result] --> B[Home Query prepare + authorize + scopes]
  B --> C[Adaptador Inventario / Compras]
  C --> D[IDs y updatedAt por keyset, bloques de 500]
  D --> E[Header validado + chunks en PostgreSQL core]
  E --> F[Referencia en mensaje y memoria v2]
  E --> G[Resumen acotado al modelo]
  F --> H[GET ResultSet autorizado]
  H --> I[Conversación + identidad + módulo + fingerprint + versiones actuales]
  I --> J[Proyección actual del servicio existente, página de hasta 50]
  I --> K[Derivación por intersección / selección fija / resumen]
  J --> L[Tarjeta existente de Home/Chat, escritorio y móvil]
  G --> M[Modelo interrumpido]
  M --> N[Revalidar conjuntos producidos y conservar tarjetas + texto determinista]
```

No SQL generado por el modelo. Los únicos delegados de datos usados proceden de fuentes declaradas. `resultSetSource` comparte prepare, analyticsWhere/listItems/groupItems o whereOf/listOf/groupOf; no reimplementa filtros de negocio.

## Contrato v1 y proyecciones

Interno: schemaVersion, resultSetId opaco aleatorio de 32 bytes, companyId, ownerId, conversationId, sourceModule, entityType, sourceType, originOperationId, parentResultSetId, normalizedQuery, filters, sort, selectionType, totalCount, availableCount, returnedCount, completeness, coverage, provenance, createdAt, expiresAt, status, supportedActions, authorizationScope, consistencyMode, version y hash de selección. Chunks contienen únicamente `{id, revision}`; revision es hash de ID/updatedAt. No guardan documento, foto, notas, filas ni valores financieros.

Frontend: proyección cerrada de identidad del conjunto, fuente/tipo, conteos, cobertura, fechas/estado, relación padre, consistencia y acciones; la página añade plan autorizado, source y filas proyectadas. No obtiene owner/company/authorizationScope ni miles de IDs. El hash/revisiones completos solo se entregan al futuro ejecutor backend mediante validateSelection, nunca mediante el endpoint público.

Modelo: referencia, módulo/entidad, conteo, disponibilidad, cobertura/completitud y acciones realmente implementadas. Muestra opcional de cinco filas al pedir page. No recibe versiones, scopes, query interna, todo el historial ni todos los registros. Compras añade financial a la operación antes de otra generación; B mantiene la intersección de privacidad y dinero.

| Tipo conceptual | Semántica en esta entrega |
|---|---|
| Query reference | normalizedQuery conservada; refresh la reejecuta explícitamente y produce otro ID. No constituye un lote de escritura |
| Dynamic result | La consulta puede variar en una actualización explícita. No se ensancha automáticamente un resultado ya observado |
| Explicit selection | Tipo normal de lista: membresía observada guardada por IDs y revisiones, recuperada con campos actuales autorizados |
| Stable selection | ID nuevo, miembros/revisiones congelados, prueba backend para preparación futura; sin acciones de escritura |
| Aggregate | Conteos/grupos del conjunto observado; se revalidan todos sus miembros antes de divulgar y se calculan con el ejecutor existente |
| Partial | Se conserva lo disponible, con total informado, availableCount y cobertura distinta de complete |
| Evidence | Etiqueta extensible de contrato; nuevos adaptadores de archivos/documentos/fotos no se implementan ni anuncian aquí |

El contrato acepta etiquetas query_reference/dynamic/evidence para extensión controlada del servidor. Los recorridos publicados materializan listas explícitas, agregados, parciales y selecciones estables; no hay una vista viva que cambie silenciosamente de IDs. «Snapshot» significa membresía/revisiones observadas, no copia histórica de los valores de todos los campos. Cambios de revisión exigen actualizar; no se presenta un valor nuevo como si fuera el revisado.

## Persistencia y límites

Kinds `mirai-result-set` y `mirai-result-items` en la tabla core existente. Clave de header derivada por SHA-256 del identificador opaco; chunks por clave de header/ordinal. El ID también vive en metadata autorizada para poder recuperarlo: no es una credencial.

- Default TTL 24h; constructor del store permite 60s–7d. No hay panel ni cambio de configuración efectiva.
- Máximo 20,000 miembros por conjunto y 500 por chunk; header <=32 KiB. Más filas producen cobertura bounded/partial, no un falso completo. No se puede seleccionar todo un conjunto parcial fingiendo una página sin IDs.
- Máximo 32 conjuntos vivos por dueño, entre conversaciones/empresas, y 128 por empresa. Advisory locks de dueño/empresa serializan cuota + inserción; transacción evita headers/chunks incompletos.
- Cleanup de expirados al crear y en el job existente de purga Home, incluso sin conversaciones por purgar. Borrado Home elimina sus conjuntos; una conversación eliminada deja de autorizar cualquier acceso inmediatamente. No se modifica el store MCP ni se borra otro kind.
- Conjuntos de una conversación nueva se guardan inicialmente sin vínculo público y se enlazan al terminar el commit del turno. Hasta entonces no se recuperan por API. Si falla ese commit, quedan inaccesibles y caducan; no se inventa una conversación o autorización.

Capacidad está acotada, no es almacenamiento universal de millones de filas. En el peor caso por dueño, los IDs/revisiones y metadatos pueden ocupar decenas de MiB más overhead de PostgreSQL; por empresa el límite de 128 conjuntos también es finito. Los índices existentes kind/expiry se reutilizan. Una instalación con muchos tenants o necesidad >20k requerirá evaluar tablas/índices dedicados y jobs, no levantar automáticamente estos topes.

## Autorización y consistencia

Cada read, summary, aggregate, derive, select, resolve y lista comprueba conversación vigente y acceso del actor, compañía/dueño/conversación exactos, caducidad/estado, módulo y tools actuales, fingerprint actual de permisos/áreas, prepare del servicio y revisión de todos los IDs. Un ID ausente, oculto, alterado o sin versión coincidente invalida el resultado completo: no se devuelve una agregación antigua sobre un ámbito ahora restringido.

Campos de salida son los select/columns ya aprobados por cada fuente. Inventario utiliza áreas; Compras sus permisos y base documental existentes, sin importes privados adicionales. No se certifican permisos de archivo mediante este adaptador: fuentes de archivos/documentos no admitidas se rechazan o mantienen su camino anterior sin selección persistente. Tipos nuevos deben declarar su autorización propia.

Antes de persistir/divulgar recuperación determinista se revalidan los resultados producidos. El historial Home también oculta texto/recibo/filas cuando un ResultSet ya no es válido; no basta con ocultar una tabla y dejar el conteo en el mensaje. Referencias explícitas a un mensaje prevalecen sobre resultado activo; si una respuesta contiene varios conjuntos y no hay elección válida, se pide aclaración. Ante cambio crítico no se vuelve a enviar su resumen al proveedor.

Identidad distinta recibe 404 sin metadata. El dueño autorizado puede distinguir expirado (410), invalidado o revisión obsoleta (409); no se incluyen nombres/IDs del registro que originó el rechazo. La frescura del catálogo/resolver sigue siendo la del ERP existente y debe certificarse operativamente. La revisión depende de que los servicios de dominio actualicen updatedAt; MI02 deberá validar bajo su transacción antes de cada efecto. No se entrega garantía exactly-once de escrituras.

## API y continuación

`GET /home/result-sets/:id?conversationId=...&page=1&limit=20` devuelve una página autorizada; máximo 50. `GET /home/result-sets?conversationId=...` devuelve referencias vigentes del dueño, no filas. Acciones POST por ID: derive, select, refresh, aggregate, invalidate y remove. Compañía y usuario proceden de sesión, nunca del body. Todos los endpoints emiten private/no-store.

derive acepta únicamente filtros/términos compatibles resueltos por Home Query y aplica intersección con IDs del padre; no incorpora registros nuevos al sustituir una marca/categoría. select diferencia todos del resultado frente a IDs de página (<=50), selección individual y exclusiones; crea otro ID stable sin mutar padre. validateSelection exige stable y revisiones vigentes; es contrato backend para MI02, no autorización ni escritura.

Memoria v2 conserva resultSetId activo y anterior/padre/derivado en los contextos existentes. Tarjetas y respuestas guardan las referencias asociadas a su mensaje. Home conserva el ID al «Continuar desde aquí» y en continuaciones soportadas por la gramática; una respuesta explícitamente citada manda sobre active. Resolver genérico sin ID y con varias opciones produce ambiguous_result. No se implementa interpretación general de «regresemos al primero» ni nuevos filtros NLP; el primer resultado se abre por su tarjeta/ID y los padres mediante acción funcional.

show_query_result acepta una referencia existente con summary/page/filter. Reutiliza ese conjunto sin repetir la consulta/investigación original; la validación por IDs y proyección actual sigue consultando backend. Pedir refresh crea otro resultado y deja explícita la nueva membresía. Cada explicación nueva sigue siendo una operación IA con sus límites y cuotas; ResultSet no concede tokens ni habilita un retry tras cancelar.

## Recuperación y compatibilidad visual

Si la consulta terminó y falla la redacción por cualquier causa tipada cubierta, la tarjeta permanece, con «Encontré N registros…» determinista y sin inventar investigación completa. Partial/unknown conserva esa etiqueta y no se transforma en complete. Cancelar mantiene los resultados ya producidos y autorizados, sin repetir herramientas ni propuestas. Home nuevo permite guardar ese resultado útil pese a la cancelación; sin resultado útil conserva la respuesta de cancelación previa.

Home y Chat reutilizan ResultSetCard, Button, DataTable (tarjetas móviles), Skeleton, EmptyState, ErrorState y DropdownMenu de Runly. Ofrecen paginación, selección de página/total, actualización explícita, padre, referencias anteriores y continuación. La selección fija queda en backend y puede recuperarse al reabrir. No se anuncia CRUD ni export de selección que no exista: exportadores antiguos continúan para recetas antiguas, mientras el conjunto nuevo anuncia view/aggregate/filter/select/refresh. No se ha cambiado compositor, scroll global, streaming, adjuntos ni navegación.

Herramientas no adaptadas —search_runly, fichas show_records, resultados de módulos arbitrarios, documentos/imágenes, respuestas de helpers— conservan sus guards y límites heredados; no se guardan sus JSON en el store. Si una consulta compatible llega a la cuota de retención, conserva una receta visible con advertencia de que no existe selección estable. Un rechazo de permisos durante la captura elimina la tarjeta y el conteo, no se trata como simple falta de almacenamiento.

## Migración, pruebas y rollback

No hay migración ni cambio en prisma/schema.prisma. Requiere la tabla core mcp_state ya instalada por la migración MCP existente. Se ejecutó PostgreSQL 18 desechable con Prisma real y fuentes Home reales, no una base compartida. El fixture creó un subconjunto sintético de tablas existentes, no una migración de producto.

Reproducción: `node scripts/mirai-mi01c/verify.mjs`; `node scripts/mirai-mi01c/profile.mjs`; `node scripts/mirai-mi01c/analyze-mi01b.mjs`; `node scripts/mirai-mi01c/browser.mjs`. El runner PostgreSQL exige transporte local configurado y reserva de infraestructura coordinada: `node scripts/mirai-mi01c/postgres.mjs`. Ninguno contacta proveedores reales. `--write` modifica solo evidencia C.

Rollback: revertir únicamente commits propios C y sus pruebas/SDK/validadores, coordinando cambios posteriores. No tocar los kinds intelligence/MCP ni recursos ajenos. Los kinds C pueden expirar por TTL; retirar código no exige borrar conversaciones ni estados de otros servicios. Antes de purgar manualmente C, conservar selección/evidencia única necesaria y usar únicamente esos dos kinds. Las tarjetas v3 requieren cliente/API C; clientes anteriores no reconocen la referencia como selección y deben actualizarse juntos.
