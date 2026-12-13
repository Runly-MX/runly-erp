# MI01-D — Administración, configuración efectiva y observabilidad

Fecha: 2026-12-13. Implementación local sobre la administración existente. No inicia MI02 ni certifica producción. Contratos anteriores: [A](13-MI01A-SPEC.md), [B](15-MI01B-SPEC.md), [C](19-MI01C-SPEC.md). Inventario y permisos: [23](23-MI01D-CONFIGURATION.md). Resultado y condiciones: [24](24-MI01D-REPORT.md).

## Inventario y reutilización

La pantalla existente es `AiSettingsScreen.jsx`, dentro de Configuración → MirAI e IA de runly.core. Ya tenía ámbitos instancia/empresa, configuración básica/avanzada, credenciales, catálogo, presupuestos, privacidad y consumo. Se conserva su ruta y su SDK `aiAdmin`, `company`, `AiSimpleSettings`, `AiAdvancedSettings`, `AiCompanyMode`, `AiInstanceCompanies` y `AiUsagePanel`; no hay otra administración paralela.

Backend existente: `ai-admin-routes.js`, `ai-company-routes.js`, `ai-runtime.js`, `ai-effective.js`, `ai-settings.js`, `ai-credentials.js`, `ai-usage-report.js`, `budget.js` y catálogo gateway. Nuevos contratos: `ai-admin-diagnostics.js`, `ai-admin-activity.js` y registro de rutas `ai-diagnostic-routes.js`. No se añadió proveedor, dependencia, tabla ni migración.

## Configuración efectiva

`effectiveDiagnostics` toma settings/configFor, credenciales utilizables del ámbito, snapshot y circuitOpen del runtime. Reutiliza planRoute, requestRequirements, contextPolicy, candidateCapabilities, evaluateCandidate/evaluateAdmission y recoveryDecision. No hay selector de modelos en frontend.

La respuesta v1 contiene ámbito, fecha, revisión, origen, perfil, habilitación, contexto y límites, recuperación autorizada, preferencias/pins por tarea, candidatos/admisión, proveedores, estado presupuestario y cobertura de telemetría. Un conjunto de candidatos usa una solicitud de referencia, no predice toda solicitud futura. El modelo realmente utilizado se consulta en Actividad.

Configurado, habilitado, admitido, capacidad compatible/desconocida y operación comprobada son distintos. Una clave no acredita disponibilidad, saldo ni créditos. Se muestra `unverified` sin evidencia operacional persistida; un circuito abierto es `temporarily_unavailable`. El ledger puede bloquear un candidato pagado sin inferir saldo externo. La empresa heredada conoce el bloqueo, pero no recibe importes del presupuesto global a través de diagnóstico.

Se verifica frescura antes de entregar la vista/plan administrativo; `/effective` y simulación devuelven 503 si no puede comprobarse. No se devuelven targets internos, apiKey, baseUrl, cabeceras, contenido ni entorno completo. Los modelos heredados no catalogados ni declarados se omiten en la proyección del pin; sí se identifica la variable que fuerza el proveedor. Las credenciales conservan su contrato de escritura exclusiva y huella irreversible existente, no una clave parcialmente enmascarada.

## API y permisos

Las siguientes rutas existen bajo `/ai/admin` y `/ai/company`:

| Método / ruta | Contrato |
|---|---|
| GET `/effective` | Diagnóstico efectivo sanitizado |
| POST `/simulate` | Requisitos/escenario/propuesta validada, sin efectos |
| POST `/preview` | Settings + revisión; diferencias anterior/propuesta/efectiva, tareas y pins; no guarda |
| GET `/activity` | Paginación backend, límite20 por defecto y50 máximo |
| GET `/activity/:id` | Detalle sanitizado del mismo ámbito, 404 si no existe o pertenece a otra empresa |
| GET/PUT `/settings` existentes | Lectura con diagnóstico y guardado por los servicios existentes |

Instancia requiere autenticación, `core.instance.read/update` según operación y `requireInstanceAdmin`; empresa requiere `core.ai.company.manage`. El tenant de empresa viene del middleware de sesión. Los parámetros de actividad/simulación están cerrados: un `companyId` del cliente no cambia el ámbito. Cache-Control privado/no-store. Las rutas de credenciales, prueba explícita, catálogo, cuota y consumo se conservan.

## Simulador sin efectos

Admite tarea declarada, perfil propuesto, herramientas/visión/estructura, entrada/salida estimadas, trabajo acumulado, razonamiento avanzado, clases de privacidad, dinero y disponibilidad hipotéticos, fallo y settings completos propuestos. No interpreta semánticamente una pregunta. El presupuesto hipotético no acredita el ledger, ni modifica una reserva.

Los destinos se obtienen de planRoute; requisitos y admisión son los de A/B. Se explican proveedor/modelo, capacidades conocidas, ventana/salida, privacidad, costo máximo estimable con catálogo del repositorio, exclusiones, pin, preferencia y fallback. La recuperación hipotética informa una posibilidad bajo el plan, no ejecuta una recuperación. Las exclusiones agregadas no son un sondeo remoto.

Los escenarios UI incluyen consulta exacta (solo envolvente IA), conversación ligera, tarea avanzada, imagen, documento financiero, contexto extenso, Groq no disponible, presupuesto cero, pin vigente, política local, documento restringido, fallback desactivado y declaración hipotética sin herramientas. Las políticas hipotéticas no se guardan. El API permite una propuesta completa; la UI ofrece perfil y los escenarios, mientras la edición detallada permanece en Modelos y enrutamiento.

La compañía personalizada aplica resolveCompanyConfig/clampCustom incluso sobre una propuesta. No puede debilitar la gobernanza de instancia ni tomar sus claves. Un pin de infraestructura sigue vigente durante la simulación. No hay fetch de proveedor, herramientas empresariales, lectura de registros, reserva, cargo, mutación de circuito ni persistencia de propuesta.

## Guardado, concurrencia y compatibilidad

El editor conserva borrador/base, muestra diferencias y restricciones, permite descartar y requiere aplicar después de revisar. El navegador advierte al recargar; cambios de sección, ámbito, empresa y enlaces internos pasan por la guarda existente y ConfirmDialog. No se modificó SegmentedControl compartido. Un cambio recibido mientras hay borrador no lo sustituye silenciosamente.

El runtime calcula revisión SHA-256 de configuración normalizada y fila de empresa, incluyendo gobernanza. Guardar con revisión toma un advisory lock transaccional común, vuelve a leer dentro de la transacción, compara y responde 409 si cambió. Cuota/modo de empresa también aceptan revisión. Los clientes D la envían. Por compatibilidad, clientes anteriores sin revisión siguen pudiendo guardar; se serializan, pero no reciben detección optimista de una edición iniciada antes. Actualizar clientes conjuntamente para exigir esa protección operativa.

La validación administrativa rechaza nuevos modelos/proveedores incompatibles o un pin sin destino. La lectura de configuraciones históricas conserva el contrato anterior y la admisión del runtime: no se reescriben ni se reemplazan por defaults por una nueva regla de editor. `advanced` ahora usa prefault para completar routing/modelCapabilities omitidos; corrige el fallo de herencia sin ampliar ningún límite.

Configuración persistida se recarga después de guardar. La siguiente llamada verifica el stamp; la actualización periódica existente es30s. Env/pins requieren administración de infraestructura y reinicio/recreación del proceso; ningún archivo .env se edita desde UI. Auditoría existente registra metadatos administrativos seleccionados, sin credenciales ni diferencias de entorno.

## Actividad y estados de ResultSets

La consulta pagina `chat_mirai_run`, ordenada por fecha/ID y limitada en backend. Filtros: periodo UTC, proveedor, modelo exacto, tarea declarada en aiCalls, superficie, estado, causa y recuperación. JSON containment aplica el filtro por tarea/fallback en PostgreSQL. Dos consultas Prisma por página: filas proyectadas y count. No se descarga el historial para agregarlo en navegador. No hay polling.

operationView es una allowlist; no devuelve actor, conversación, preguntas, respuestas, tool_calls/argumentos, error crudo ni contexto arbitrario. Conserva identificador administrativo autorizado, fecha, perfil, destinos, intentos/rondas, tokens y tiempo, causa, límites y cobertura. Una recuperación anterior se reconoce por fallbackFrom aunque la última ronda haya sido normal. Costos de llamadas conocidas se muestran separados del total financiero, que continúa en el ledger.

Home/direct añaden únicamente queryState/resultState sin IDs, conteos ni filas: completed/partial/unknown y available/partial/unknown al finalizar. Generación interrumpida puede coexistir con consulta completada. Históricos sin esos campos permanecen desconocidos. Este estado histórico no acredita acceso o vigencia actual de un ResultSet.

Expiración, invalidación, revisión cambiada, revocación y cuota de retención siguen siendo causas del servicio C y se consultan bajo la autorización del usuario de la conversación. El administrador de métricas no obtiene handles ni acceso a registros. No se inventa telemetría histórica de esos eventos si nunca se registró; MI01-E debe verificar su diagnóstico conjunto. Constantes C permanecen: TTL24h,32 por dueño,128 por empresa,20k miembros, revalidación completa.

## Presupuesto y rendimiento

Se reutilizan micro-USD enteros, CHARGE_SQL, reservas, incertidumbre, conciliación y periodos de budget.js. Comprometido incluye reservas/incertidumbre; no son importes aditivos. Pending del ledger es estimación pendiente de conciliación, no la reserva. La UI conserva seis decimales y diferencia cuota propia del presupuesto compartido que también la limita. Saldo/créditos externos: desconocidos salvo la prueba explícita ya existente.

Actividad/diagnóstico se cargan bajo demanda; los componentes operativos se importan lazy desde la pantalla ya existente. Claves de consulta incorporan usuario/empresa/ámbito, sin conservar esos datos en caché tras desmontar. Las listas cancelan su fetch, no sondean proveedores y tienen Skeleton/ErrorState/EmptyState. Tablas móviles usan tarjetas y actividad tiene una sola paginación backend. Mediciones y límites de su interpretación: [informe](24-MI01D-REPORT.md).

## Reproducción y rollback

`node scripts/mirai-mi01d/verify.mjs --write`; `config-map.mjs --write`; `profile.mjs --write`. Con reserva libre, imagen existente y transporte local configurado: `integration.mjs`, después `gallery.mjs`. Solo ese runner crea PostgreSQL desechable; no opera una base compartida. Los scripts no leen .env.

Rollback: revertir únicamente commits D propios, coordinando cambios posteriores, sin restaurar archivos ajenos. No hay migración ni datos/configuración reales cambiados que revertir. Campos aditivos de telemetría pueden permanecer; clientes anteriores ignoran diagnostics y revisiones. No revertir automáticamente las correcciones de defaults/frescura/serialización. No iniciar fases posteriores ni publicar por este documento.

El editor mantiene el borrador durante un refetch exitoso y al rechazar una revisión obsoleta; solo Descartar carga explícitamente la versión persistida actual. [Tres comprobaciones de navegador con DB/auth en memoria](evidence/mi01d-draft.json) verifican estas transiciones, separadas del laboratorio PostgreSQL.
