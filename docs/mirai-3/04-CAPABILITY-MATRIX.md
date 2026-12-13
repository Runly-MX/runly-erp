# MCP y cobertura de capacidades

**REPRODUCIDA EN LABORATORIO**: `node scripts/mirai-mi00/capabilities.mjs` instancia registros reales con Prisma vacío; no ejecuta operaciones. Resultado: **71 herramientas MCP**, **21 módulos de adaptadores** (Inventario legacy adicional), **309 filas herramienta/operación/modo**. Las filas prepare/commit pueden repetir una operación: 309 no significa 309 operaciones únicas. El registro MirAI se instanció para 17 módulos sin errores. [Matriz completa](evidence/capabilities.md), [JSON procesable](evidence/capabilities.json).

La matriz contiene módulo, operación, UI, Home, MirAI, MCP, adaptador, permiso, filtros, agregación, búsqueda, escritura y brecha. “Módulo UI presente” no afirma que cada operación MCP tenga un botón equivalente; “fuente Home” no acredita equivalencia entre operaciones. El campo sharedService localiza el adaptador que compone los servicios, no presume un servicio único para todas sus operaciones. El descriptor de entrada es la autoridad para los filtros exactos. Esta cautela evita inventar paridad por nombre.

## Resumen por módulo

**CONFIRMADA EN CÓDIGO**: fuentes en `home-query/sources`, capacidades MirAI en `mirai-actions-wiring.js`, adaptadores MCP en `mcp/registry.js`. Disponible siempre significa disponible por contrato, condicionado a instalación, empresa y permisos actuales.

| Módulo | Home determinista base | MirAI por módulo | MCP | Servicio reutilizable / brecha |
|---|---|---|---|---|
| Inventario | count/list/group/duplicates | consultas y propuestas fuera del Home | legacy read/prepare/commit | inventory analytics, acceso por áreas; foto ausente sin filtro Home |
| Flota | vehículos y reportes; medidas costo | vehículos/detalles/resumen/conductores | 7 lecturas, 4 acciones | capacidades y servicios flota; documentos/reportes paginados adicionales en MCP |
| Compras | órdenes y facturas | pendientes, búsqueda, aprobaciones, gasto | 4 lecturas, 3 acciones | servicios de compras; conciliación factura/OC/recepción no es un plan universal Home |
| Proyectos | tareas, no entidad proyectos | tareas/proyectos/carga/tiempo | 8 lecturas, 5 acciones | servicios del módulo; gramática confunde entidad proyecto con dimensión de tareas |
| Calendario | eventos | eventos/resumen/espacios/calendarios | 5 lecturas, 3 acciones | servicio de calendario y acceso individual |
| Archivos | búsqueda como fuente memory | search_runly; documentos temporales | 4 lecturas, acción + import + intelligence | files ACL/content index; inteligencia MCP no expuesta directamente al toolset Home |
| Notas | sin fuente analítica base | búsqueda/detalle/carpetas/tags | 5 lecturas, 3 acciones | capacidades compartidas y paginación MCP; falta gramática analítica |
| RRHH | sin fuente base | empleados/detalle/resumen/catálogos | 7 lecturas, 2 acciones | servicio RRHH; falta conteo determinista Home |
| PFM | widget, sin fuente analítica base | resumen/carteras/movimientos/gasto | 8 lecturas, 4 acciones | contexto de propietario; no sustituir por suma empresarial genérica |
| Ledger | widget/búsqueda, sin fuente base | cuentas/transacciones/resumen | 6 lecturas, 2 acciones | servicios financieros; importación es propuesta fuera de Home |
| Contactos | búsqueda, sin fuente base | búsqueda/detalle/resumen | 3 lecturas, 2 acciones | consulta compartida, no agregación Home |
| Canvas | búsqueda, sin fuente base | tipos/tableros/resumen/hotspots | 4 lecturas, 2 acciones | permisos por tablero |
| Attendance | widget, sin fuente base | presencia/cuotas/horas/extra | 5 lecturas, sin acciones | servicio de asistencia; interfaz analítica distinta |
| Documents | sin fuente base | búsqueda/metadatos/tipos/plantillas | 4 lecturas, 1 acción | usa permiso files.assets.read para archivos; no suponer documents.* en todo |
| Studio | sin fuente base | capacidades propias | 9 lecturas, 6 acciones | generación/diseño ya existen; no reinventar reportes desde cero |
| Chat | historial propio/Home separado | capacidades de llamadas | 6 lecturas/transcripciones | transcript access y grabaciones; Home excluido de búsqueda de Chat |
| Automations | búsqueda, sin fuente base | capacidades registradas | puede no producir herramientas de dominio si no hay operaciones | inspeccionar registro generado; automatización no debe heredar consentimiento MCP |
| Website / Catalog / LMS | sin fuente base | sin registro equivalente directo en stack auditado | 5/3/15 lecturas, 5/3/35 acciones | adaptadores existentes; 35 acciones LMS no deben cargarse todas en prompt |
| Identity / Activity | búsqueda/widget | vía herramientas globales según permisos | 1/1 lectura | scopes identidad/actividad; no asumir acceso completo por tener runly:read |
| Growth | sin fuente base | capacidades registradas | sin adaptador de fábrica auditado | brecha inversa: MirAI puede tener más que MCP |
| RME3 | manifest.homeQueries validado | herramientas declaradas dinámicas | schema mcp discovery + acciones declaradas vía core | no hay acceso SQL arbitrario; compatibilidad depende de contratos específicos |

## Recorrido MCP actual

**CONFIRMADA EN CÓDIGO**:

```mermaid
flowchart LR
  A[Cliente externo MCP] --> B[router y server: schemas y OAuth]
  B --> C[capability-facade / createMcpCapabilities]
  C --> D[discover: módulos instalados scopes permisos]
  C --> E[domain-runtime query]
  C --> F[intelligence-runtime]
  E --> G[Adaptador y servicio interno]
  C --> H[prepare: snapshot fingerprint y TTL]
  H --> I[Aprobación explícita web del propietario]
  I --> J[commit: transacción y reautorización]
  J --> G
  F --> K[Servicios de extracción búsqueda conciliación y store]
```

`access.js` comprueba perfil activo, membresía, rol, grants de empresa, módulo instalado/habilitado y permiso. OAuth scopes se intersectan con grant vivo; `runly:read` no concede todos los dominios. `domain-runtime.js` revalida dentro de transacción para commit, detecta cambio del fingerprint y hace replay idempotente. Propuesta caduca a los 600 s. Permiso de escritura no suprime permiso de lectura necesario para revisar un cambio sensible.

`intelligence-tools.js` separa `query` y `run`: run crea estado técnico temporal y no registros empresariales; no exige aprobación empresarial para leer/procesar archivos autorizados. Tiene scopes y cuotas propios, acceso a OCR y paginación por fuente/unidad/offset. No convertir `readOnlyHint` del protocolo en autorización; el runtime decide.

## Reutilización propuesta

**HIPÓTESIS / decisión de arquitectura**: extender `services/intelligence/capability-registry.js`, ya neutral al transporte, con ejecutores y contexto interno validados. Conservar adaptadores y servicios. El registro actual genera hash y filtra descriptors; no es todavía un ejecutor universal de Home/MirAI/automatizaciones. Añadir ejecución requiere mantener el mismo control de permisos/alcance del servicio y definir qué sustituye al consentimiento OAuth para una sesión interna.

MirAI no necesita conectarse a su propio MCP por HTTP: eso añade token OAuth, consentimiento duplicado, serialización, latencia y una segunda gestión de sesión. No se encontró una necesidad de aislamiento que obligue a ese transporte. Usar llamadas internas a capacidades autorizadas con límites; mantener MCP como adaptador externo. Excepciones posibles: módulo remoto en otra instancia con identidad y consentimiento propios; fuera del alcance actual.

**PENDIENTE DE VERIFICACIÓN**: qué módulos están instalados y activos para la empresa real, roles y áreas de la persona, schemas RME3 desplegados y paridad de operaciones individuales UI/servicio. Coordinar cambios con la sesión activa MCP antes de tocar sus archivos.
