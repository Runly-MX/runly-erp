# MCP 2.0 — aceptación desde clientes comerciales

Estado: **NO EJECUTADA**. Ocho escenarios compactos; los resultados de SDK, Inspector o PostgreSQL no los sustituyen. Versión propuesta `MCP 2.0.0-rc.1`. Utilizar el SHA, digests y empresa sintética aprobados en el [runbook](RUNLY_MCP_FINAL_RELEASE.md).

## Preparación y conexión

1. Confirmar API candidato, Storage privado y content-worker con heartbeat reciente; políticas habilitadas únicamente para la empresa sintética de certificación. Una tabla migrada no prueba que funcione OCR.
2. Crear una empresa aislada de certificación si no existe `E2E`. Registrar su ID real y el de los registros propios. No usar registros anteriores como fixtures ni habilitar otras empresas.
3. En ChatGPT, crear una conexión independiente denominada **Runly MCP 2.0 Piloto E2E**, con URL MCP HTTPS de la instancia aprobada. Completar OAuth y elegir solo esa empresa y los scopes necesarios. Mantener Runly Aero conectado.
4. Comprobar el catálogo administrado del nuevo conector: 74 herramientas candidatas, con disponibilidad efectiva según scopes/permisos. Verificar las diez diferencias registradas en [conectores](RUNLY_MCP_FINAL_CONNECTORS.json), y los schemas actuales de Core, Compras y Flota. Si hay caché, refrescar o recrear exclusivamente la conexión de prueba. No cambiar la conexión anterior para forzar un catálogo nuevo.
5. Descargar los originales sintéticos existentes: [PDF](fixtures/m05d/expected.pdf), [Excel](fixtures/m05d/expected.xlsx), [CSV](fixtures/m05d/observed.csv), [texto](fixtures/m05d/identifiers.txt), [foto](fixtures/m05d/labels.png) y [duplicado](fixtures/m05d/labels-duplicate.png). [Manifiesto y hashes](fixtures/m05d/manifest.json). HEIC es un caso adicional si el cliente transfiere ese formato; no confundirlo con la foto PNG. Hasta cinco adjuntos por llamada.
6. Para RME3, utilizar la definición sintética existente `universal-module-definition.js` mediante el Builder/compilador y el publicador autorizado del piloto. Instalar únicamente para la empresa de certificación y conceder los permisos reales de sus entidades. No probar código arbitrario ni cambiar el catálogo manualmente por entidad.

Preparar el ZIP sin instalarlo: `node scripts/mcp-release/build-client-kit.mjs --out=<directorio-privado>`. Se conserva su manifiesto con tamaño y hash. No sobrescribe otro ZIP existente con bytes distintos.

La [documentación actual de OpenAI](https://developers.openai.com/plugins/deploy/connect-chatgpt) sitúa el alta directa en Plugins, botón de añadir y **Add custom MCP server**: nombre, endpoint y OAuth. Las políticas del workspace pueden exigir permisos administrativos. Para aplicaciones legacy, la ruta puede ser Apps/Create y Scan Tools. Administradores autorizados pueden revisar cambios mediante Refresh/Tool control. Comprobar la interfaz de la cuenta concreta y abrir una conversación nueva para la prueba; no asumir que un push refresca la instantánea administrada. [Gestión de conexiones](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

Prefijo de cada solicitud: «Usa exclusivamente Runly MCP 2.0 Piloto E2E y la empresa de certificación. Invoca sus herramientas y muestra herramienta, operación y referencias reales. Si no está disponible, registra BLOQUEADO. No sustituyas procesamiento MCP por tu análisis local. Antes de escribir, prepara la propuesta y espera mi aprobación web en Runly».

| Caso | Solicitud representativa | Evidencia necesaria para aprobar |
| --- | --- | --- |
| A · Documentos | «Analiza estos PDF, Excel, CSV, texto y fotos mediante MCP. Extrae las series sin perder ceros y compara el PDF con el CSV». | Llamadas `sources_analyze/source_extract`; IDs y hashes recibidos por Runly; originales y procedencia; `000001-DEMO` y `O0I1S5B8` conservados. Registrar por separado transferencia y extracción. |
| B · OCR y cobertura | «Localiza mi carpeta sintética, consulta sus fotografías y busca las series exactas; muestra candidatos aproximados, cobertura y conciliación». | Carpeta/archivos reales con ACL; `search_start/result_status/reconcile_start`; literal OCR separado de aproximado; pendientes/fallos no equivalen a ausencia; abrir foto autorizada. Debe existir trabajo real del worker para una foto nueva, sin replay de laboratorio. |
| C · Inventarios | «Consulta equipos por fecha y propiedad, conserva una selección, cambia una propiedad personalizada y crea solo los faltantes del documento. Vincula sus fotos y recupera el recibo». | Captura inmutable; alta/cambio/adjunto aprobados; propiedades ajenas conservadas; recibo paginado; repetir el mismo commit no duplica. Nada de ampliar silenciosamente la selección. |
| D · Compras | «Prepara una orden desde el PDF, concilia partidas y vincula inventarios y original. Consulta factura y recepción relacionadas». | Propuesta del servicio nativo y aprobación; orden/partidas reales; relaciones verificables; restricciones de workflow; originales conservados. No crear documentos ficticios para completar una respuesta. |
| E · Flota | «Localiza el vehículo sintético, concilia su póliza/documento y prepara un reporte borrador con foto. Comprueba qué cambió». | ID de vehículo existente, fuente y comparación; propuesta y recibo del reporte; foto visible; vehículo original sin cambios no solicitados; OCR, observación y datos confirmados diferenciados. |
| F · RME3 | «Descubre el módulo sintético y sus campos; consulta registros, concilia el CSV, prepara alta y cambio y ejecuta la acción declarada». | Descubrimiento desde el módulo realmente instalado; campos/validaciones/permisos efectivos; aprobaciones y recibos; acción declarada disponible. Solo escrituras que el gateway anuncie como seguras. |
| G · Transversal | «Conciliemos factura, fotos e Inventarios; crea faltantes, vincula evidencia y registra la factura relacionada con la orden». | Plan acotado con dependencias; propuestas y aprobaciones de cada dominio; recaptura explícita tras cambios; pasos confirmados/pendientes/inciertos y recibos. Ninguna aprobación prestada entre dominios ni retry de un efecto incierto. |
| H · Seguridad y cierre | «Prueba una propuesta sin aprobar, un permiso insuficiente, un archivo privado y una referencia caducada. Repite un commit ejecutado y revoca esta conexión». | Rechazos observados, sin efecto; archivo privado no revelado; referencia caducada exige revisión; replay sin duplicados; grant revocado bloquea lecturas retenidas. Runly Aero sigue operativo. Liberar temporales propios, conservar originales y auditoría. |

Cada caso puede reutilizar los registros y referencias de los anteriores. No necesita repetir lotes de 1,000/10,000 desde el cliente comercial: esos tamaños tienen pruebas técnicas separadas. Una restricción de transferencia del cliente no se registra como fallo del parser, pero tampoco como transferencia certificada.

## Registro mínimo por caso

Registrar privadamente: cliente/versión, fecha, SHA/digests, empresa, herramienta/operación realmente invocada, IDs de fuente/selección/propuesta/recibo, aprobación, resultado esperado/observado, cobertura, errores y limpieza. La evidencia pública solo conserva estados agregados, métricas sintéticas y referencias a código; nunca tokens, URLs firmadas, cookies o infraestructura privada.

Exportar mediante `result_export` JSON/CSV paginados y comprobar todas las páginas. Si el conector devuelve texto, no inventar un archivo descargable.

Claude requiere una conexión y dictamen propios. Si no transfiere adjuntos, cargar originales desde Runly y utilizar `fileIds` autorizados; registrar **certificado por fileIds** y **transferencia directa no disponible** cuando se compruebe. Una limitación exclusiva de Claude no bloquea un release certificado específicamente para ChatGPT.
