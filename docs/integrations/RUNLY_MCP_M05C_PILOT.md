# M05-C — piloto acotado y reversión

Código revisable: `5a4a736f47bdd88566e98588a5031bb9b9c843f3`. [Dictamen y evidencias](RUNLY_MCP_M05C.md). Preparación documental completa; no hay imagen nueva, publicación, push, migración remota ni despliegue ejecutados. La URL operativa indicada por el propietario se conserva solo en documentación privada. El piloto comparte la base de desarrollo; E2E está autorizada para datos sintéticos.

## Punto de autorización

C11 exige tratar el acceso desde una cuenta real como punto de autorización, sin declararlo certificado. El siguiente alcance a aprobar es actualizar únicamente el piloto al SHA indicado y habilitar una conexión de prueba aislada en ChatGPT para E2E. No incluye producción, reemplazar la conexión actual de Runly Aero, publicar instaladores ni hacer push de main. Si la infraestructura exige push, permisos nuevos o una interrupción compartida, identificar esa acción antes de ejecutarla; no empujar commits concurrentes de otras sesiones por conveniencia.

La aprobación del piloto acepta una prueba acotada, no el cierre de los advisories residuales ni una autorización de producción. El catálogo administrado de la App necesita intervención de su propietario/administrador: el paquete Aero V6 solo contiene referencia de App y presentación; no expone servidor MCP, allowlist o schemas editables. Cambiar su descripción/versionado no actualiza esas herramientas.

## Antes de la actualización autorizada

1. Volver a comprobar main, diffs y registro de sesiones. Preservar cambios concurrentes. El snapshot candidato ya incluye commits MirAI coordinados anteriores; no incorpora ediciones posteriores del working tree.
2. Guardar privadamente el digest/tag anterior del API del piloto, configuración efectiva MCP/Storage/worker, grants/clientes de prueba y revisión de la base. Esta lectura debe ocurrir antes de sustituir el servicio, pues hoy no se conoce ese digest.
3. Medir unidades Windows del workspace, temporales y datos Docker/WSL; coordinar el único trabajo pesado y reservar hasta 4 GiB. No reiniciar Docker/WSL ni tocar servicios de otras sesiones. Reutilizar DB/Storage/worker compatibles.
4. Construir desde el SHA exacto, no desde el working tree ni desde node_modules locales mezclados. Puede usarse git archive de ese SHA como contexto de construcción; no crear ramas, clones o worktrees sin autorización. Respetar GC/retención de BuildKit, labels de propietario y rotación de logs. Registrar digest final y SBOM/escaneo del artefacto antes de promoverlo al piloto.
5. Repetir los gates sobre ese artefacto y su configuración: privacidad, secretos con Gitleaks 8.30.1, dependencias, autenticación/ACL, SDK/Inspector y smoke. Las pruebas locales actuales no son CI remota ni certificación de una imagen aún no construida. No despachar CI contra otra revisión y atribuírsela al candidato.

La regresión local pasó 201/201 con Inspector, y el escaneo del índice candidato pasó privacidad/Gitleaks. La política de dependencias pasa. No se ejecutó GitHub Actions porque los commits locales no se publicaron.

## Migraciones y configuración

M05-C no agrega migraciones de negocio nuevas. Confirmar el estado de las migraciones aditivas de la fase foundation: `20261016120000_runly_mcp`, `20261030000000_mcp_rate_activity` y las migraciones Content Intelligence/Files requeridas por esa instalación. Un despliegue real usa su historial de migraciones; no ejecutar db push ni los DROP de los runners sintéticos sobre la base compartida. Las migraciones de Notes/Chat/Studio añadidas al bootstrap de tests reproducen su instalación existente; no implican que haya que volver a aplicarlas remotamente.

Configuración orientativa, con destinos documentales:

```dotenv
RUNLY_MCP_ENABLED=true
RUNLY_MCP_PUBLIC_URL=https://pilot.example/mcp
RUNLY_MCP_WEB_URL=https://pilot.example
RUNLY_CONTENT_WORKER_TOKEN=<secreto-privado-del-piloto>
```

Los valores reales se cargan desde configuración privada. Resource/issuer/URLs OAuth deben pertenecer al piloto; no transferir tokens de la conexión actual a otro recurso. `SUPABASE_URL`/Storage y la clave de servicio permanecen exclusivamente en el backend. Bucket privado `runly-files`, originales con SHA-256 y políticas Files actuales. No exponer object keys, credenciales ni URLs firmadas en evidencias versionadas.

Inspeccionar la política existente antes de cambiar una política global compartida. Para E2E: SMART, manualOcr habilitado, procesamiento automático deshabilitado durante las pruebas acotadas, concurrencia 1, un thread, memoria 768 MiB, máximo 10 MiB/archivo y límites actuales de páginas/tiempo. El worker debe anunciar protocolo/modelos compatibles y heartbeat reciente; no certificarlo con una fila sembrada. Mantener cuotas, scheduling y compensación. Registrar cualquier ajuste necesario y restaurar la política anterior después de la certificación.

Consentimiento de la conexión de prueba: solo empresa E2E y scopes necesarios (`runly:read`, `files:read`, `files:write`; Inventarios read/write únicamente para la vinculación nativa que se pruebe). No habilitar core:write ni escrituras universales para sortear A05. Las importaciones/reindexaciones conservan aprobación web explícita; el bearer MCP no la sustituye.

## Intervención de cuenta y refresco

Después de verificar el API piloto, el propietario/administrador debe configurar una App/conexión separada de prueba hacia su `/mcp`, manteniendo la conexión actual. Actualizar su catálogo/allowlist/schemas administrados, autorizar OAuth del piloto para E2E y refrescar herramientas en ChatGPT; si el cliente conserva el catálogo, reconectar esa conexión de prueba y comenzar una conversación nueva.

Punto exacto para intervenir: antes del primer adjunto desde la cuenta, verificar en esa conversación que aparecen las 71 herramientas, incluidas `runly_intelligence_query`, `runly_intelligence_run`, `runly_files_import_prepare` y `runly_files_import_commit`, con scopes efectivos y `_meta["openai/fileParams"] = ["files"]` en las herramientas de transferencia. Si la administración de la App no permite actualizar el servidor/catálogo desde las herramientas disponibles, el propietario debe realizar ese cambio en su consola. No editar `.app.json`/plugin.json suponiendo que eso lo reemplaza.

La documentación de [OpenAI](https://developers.openai.com/plugins/reference) describe fileParams; esta declaración no prueba disponibilidad comercial. [Claude custom remote](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) no ofrece file transfers: usar carga en Runly e IDs autorizados. Claude debe evaluarse por separado; no reutilizar el resultado SDK como prueba de cuenta.

## Certificación posterior, en E2E

Registrar cliente/versión, SHA y digest realmente desplegados, scopes, empresa sintética, resultado por paso y evidencia mínima sin secretos. Crear solo objetos identificables como M05C; no borrar archivos/registros preexistentes.

1. whoami, empresas, módulos, schemas y capabilities: empresas consentidas y 71 herramientas.
2. Adjuntar PDF, Excel, CSV, texto y fotografía; analizar varios hasta el límite de cinco. Comprobar hashes/valores originales, fuentes privadas y expiración.
3. Resolver la carpeta autorizada, consultar OCR real y geometría, buscar y conciliar. La factura/CSV no cuentan como fotografía; no corregir ambiguos automáticamente.
4. Obtener summary, differences, evidence, páginas completas y exportación. Verificar enlaces a fotografías con sesión autorizada; registrar cobertura parcial y falsos positivos.
5. Importar/vincular originales y reindexar mediante prepare/aprobación web/commit. Probar rechazo sin aprobación, caducidad, idempotencia y revocación.
6. Liberar temporales y comprobar cleanup. Si se reproduce 165/300, generar el corpus desde intelligence-corpus.js con multiLabel y registrar nuevos IDs/links del piloto; los enlaces del laboratorio retirado son solo evidencia histórica.

Pasos SDK e Inspector ya tienen resultados locales independientes. Hasta completar esta secuencia desde la cuenta real, ChatGPT y el piloto continúan NO CERTIFICADOS. Probar Claude con su propia conexión y la alternativa por fileIds; no aceptar rutas locales ni relajar SSRF.

## Reversión

- Deshabilitar/revocar solo la conexión y grants de prueba y detener nuevas pruebas de M05C.
- Restaurar únicamente API/configuración anterior del piloto mediante el digest guardado antes del cambio; conservar DB, Storage y originales. No hacer reset de main ni purgas globales.
- Las migraciones aditivas compatibles se conservan; no hacer down/drop sobre la base compartida para revertir código. Si falta compatibilidad, deshabilitar MCP del piloto y revisar el caso concreto.
- Restaurar las políticas de E2E ajustadas para la prueba. Retirar solo objetos/recursos temporales propios tras conservar la evidencia final; no borrar datos previos ni credenciales de otras conexiones.
- Verificar health, metadata OAuth, rechazo sin token, descubrimiento autorizado y funcionamiento de la conexión anterior. Registrar evidencia y cualquier recurso conservado con motivo/tamaño.

Producción permanece NO APTO hasta resolver los riesgos de release y certificar el piloto/cuenta. A05 mantiene bloqueada la ampliación de escrituras universales.
