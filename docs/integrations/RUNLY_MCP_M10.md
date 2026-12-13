# M10 — Inteligencia y operaciones entre dominios

Entrega local de desarrollo del 13 de diciembre de 2026, sobre M01–M09. [Verificación](RUNLY_MCP_M09_M10_VERIFICATION.json), [mediciones](RUNLY_MCP_M09_M10_RESULTS.json) y [recursos](RUNLY_MCP_M09_M10_RESOURCES.json). El piloto y la certificación en un cliente comercial conservan los pendientes de [M05-D](RUNLY_MCP_M05D.md).

## Relaciones autorizadas

`core.cross_domain_relations` recibe un extremo tipado y un presupuesto: profundidad 1–3, hasta 50 nodos y 100 aristas. Consulta relaciones persistidas, referencias nativas y relaciones declaradas RME3. Autoriza cada extremo con el servicio original; omite extremos inaccesibles y rechaza presupuestos excesivos. Un límite alcanzado informa cobertura parcial. No entrega bases completas.

Soporta Inventarios y sus relaciones de compras, fotos y empleado asignado; Compras y sus documentos, proveedor y archivos; Flota y sus vehículos, pólizas, conductores, reportes y documentos; Contactos como proveedor; RH como titular de equipos/documentos; entidades personalizadas, relaciones declaradas y adjuntos autorizados. Las referencias externas RME3 admitidas se limitan a los destinos explícitos Inventory/Fleet/HR/Contacts. Proyectos o mantenimiento sin relación persistida soportada no aparecen como aristas inventadas: se consultan por sus servicios especializados.

La semántica de la respuesta es `declared-or-persisted-relations-only`. No usa similitud textual para afirmar relaciones. Coincidencias exactas y candidatos aproximados permanecen en las fuentes/conciliaciones; una relación propuesta requiere preparación, revisión y commit del servicio autorizado.

## Planes acotados y revisables

Las operaciones `core.operation_plan_create/read/advance/recover/release` mantienen un plan durable de 1–12 pasos. Cada paso identifica una consulta o acción de un servicio registrado, entrada tipada, dependencias previas explícitas y referencias a resultados previos. Las referencias solo pueden rellenar propiedades ya presentes en una plantilla; se rechazan ciclos, rutas peligrosas, código, SQL y destinos arbitrarios.

`advance` captura cada consulta una sola vez y prepara las propuestas cuya dependencia está confirmada. Las consultas conservan sus referencias; no vuelven a seleccionar silenciosamente. Cada propuesta de dominio se aprueba en su propia URL. Después se prepara y aprueba `core.operation_plan_run` con los pasos concretos revisados. Esta aprobación adicional coordina la ejecución y **no reemplaza las aprobaciones de Inventarios, Compras, Flota u otro dominio**.

El estado se guarda en `mcp_state`, ligado a identidad, consentimiento y empresa. Se limita a 16 planes activos por propietario, 128 por empresa, 256 KiB de entrada y 1 MiB de estado. Los planes sin efectos vencen a los 45 minutos; los que han despachado escrituras conservan un tombstone durable. Terminar o cancelar todos los pasos los retira de la cuota activa.

Antes de llamar a un servicio, el paso queda `running` bajo bloqueo. El efecto ocurre mediante el commit original y fuera de la transacción del estado del plan. Solo un resultado confirmado habilita dependencias. Un error con efecto desconocido queda `uncertain`; `recover` consulta únicamente recibos comprobados. Repetir la ejecución no redistribuye ese paso ni repite pasos confirmados. `release` cancela pendientes y conserva recibos; no deshace efectos y rechaza liberar pasos en curso/inciertos.

La garantía es **durable-dispatch con atomicidad por servicio**, nunca atomicidad distribuida. Los servicios inyectados deben aportar autorización fresca, propuesta, aprobación, commit idempotente y recuperación de solo lectura. No se incorporó un motor abierto de automatización.

## Flujos reales

La aceptación prioritaria carga un PDF digital y una foto en Storage privado, localiza su carpeta, extrae dos series, consulta OCR literal, concilia un inventario existente y otro faltante, y prepara un plan dependiente. Crea únicamente el faltante, captura IDs reales, vincula la foto, recaptura explícitamente después de ese cambio y registra una factura con relación a la orden de compra e inventarios. Verifica aprobaciones separadas, replay del commit sin duplicados, recibos y permiso sobre ambos extremos. La publicación OCR se reutiliza solo después de comprobar SHA del raster idéntico certificado en M05-C; esta entrega no ejecuta otro OCR ni certifica precisión nueva o verificación física.

El segundo flujo conserva el vehículo registrado, adjunta un documento real y crea un reporte mediante un plan aprobado. Sus notas distinguen dato del usuario, OCR, observación visual y dato confirmado. El grafo comprueba vehículo–reporte–archivo sin modificar atributos del vehículo.

Las pruebas unitarias de planes incluyen pérdida de respuesta con efecto confirmado, recuperación por recibo, dependencias bloqueadas, ejecución concurrente única, otra identidad/consentimiento y captura inmutable de una consulta. Las pruebas reales también recuperan recibos y repiten commits sin multiplicar efectos. Las pruebas previas M06–M08 conservan sus inyecciones reales de rollback, savepoints y respuesta perdida.

Las mediciones son de este laboratorio, no SLA. El flujo prioritario realiza miles de consultas SQL por la revalidación de servicios, permisos y revisiones de cada paso; el JSON conserva el coste completo. No se elevaron presupuestos certificados ni se presenta el flujo como optimizado para producción.

## Continuidad e integración con MirAI

`services/intelligence/rme3.js`, `native-domain.js`, `operation-plans.js`, `cross-domain.js` y `service-sources.js` son servicios neutrales. No importan OAuth ni el runtime MCP. El host proporciona empresa, actor, permisos efectivos, scopes de lectura/escritura y `selectionBinding` de su propia identidad y consentimiento; además suministra callbacks autorizados de dominio y un invocador interno de módulos. El adaptador MCP traduce exclusivamente su propia identidad a ese contrato.

Una prueba real llama al servicio RME3 con una identidad neutral y consentimiento independiente de solo lectura: puede consultar, no escribir ni leer el handle creado por MCP. No se transfieren tokens, grants ni consentimiento entre transportes. La adopción por MirAI requiere que su host implemente estas fronteras con su autorización real; no se declara ya integrado su flujo conversacional.

Se coordinó el alcance en el registro privado de sesiones de MirAI: no se editaron conversaciones, routing adaptativo, gateways o administración de IA. Las referencias de fuentes, selecciones, resultados, propuestas y recibos bastan para continuar; no se guarda una copia de la conversación. Una referencia caducada, cambiada o revocada se rechaza y exige revisión explícita.
