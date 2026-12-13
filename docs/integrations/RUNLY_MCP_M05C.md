# Runly MCP M05-C — resultado de readiness

Estado al 2026-12-12. Código candidato: `5a4a736f47bdd88566e98588a5031bb9b9c843f3`, en main. No hubo push ni despliegue. MCP 2.0 no se declara terminado. El procedimiento y la autorización pendiente están en [publicación piloto y reversión](RUNLY_MCP_M05C_PILOT.md).

La base local quedó verificada con PostgreSQL, Storage, cola, worker y clientes HTTP reales. Las nuevas capacidades todavía no están certificadas en una cuenta comercial de ChatGPT ni Claude. El propietario autorizó datos sintéticos en la empresa E2E del piloto; su URL y credenciales permanecen fuera de Git. Ese piloto comparte la base de desarrollo, pero el laboratorio utilizado aquí tuvo otra base completamente aislada.

## Checkpoints

| Checkpoint | Dictamen | Evidencia / límite |
| --- | --- | --- |
| C01 baseline/coordinación | APTO | Main existente; cambios ajenos preservados; laboratorio acotado; sin reiniciar Docker/WSL |
| C02 seguridad | APTO CON LIMITACIONES | Privacidad y Gitleaks pasan; cero advisories críticos, 22 altos, cinco moderados y uno bajo siguen en el audit |
| C03 Storage | APTO CON LIMITACIONES | [Ciclo de vida real](RUNLY_MCP_M05C_STORAGE.json); no certifica todos los proveedores ni carga sostenida |
| C04 OCR integrado | APTO CON LIMITACIONES | [Matriz real](RUNLY_MCP_M05C_FORMATS.json); calidad óptica y límites siguen acotados |
| C05 aceptación V2 | APTO CON LIMITACIONES | [Métricas 165/300](RUNLY_MCP_M05C_ACCEPTANCE.json), [165 filas y evidencias](RUNLY_MCP_M05C_RESULTS.json); falsos positivos explícitos |
| C06 rendimiento/contexto | APTO CON LIMITACIONES | 42.58% menos SQL, no 70%; modos compactos; [escala 1,000/10,000](RUNLY_MCP_M05C_SCALE.json) |
| C07 intake/límites | APTO CON LIMITACIONES | Continuación real 1,000+205; formatos grandes/adicionales conservan restricciones |
| C08 ChatGPT comercial | NO CERTIFICADO | Cuenta actual responde; catálogo visible de 67 herramientas, faltan cuatro nuevas |
| C09 clientes independientes | APTO CON LIMITACIONES | SDK e Inspector reales pasan; Claude comercial NO CERTIFICADO |
| C10 regresión | APTO | [201/201, cero omisiones](RUNLY_MCP_M05C_LEGACY.json); Inventarios 15 consultas con presupuesto 15 |
| C11 piloto | NO CERTIFICADO | Health/OAuth públicos comprobados; falta actualización autorizada y certificación de cuenta |
| C12 M06–M09 | APTO CON LIMITACIONES | Adaptadores y gate A05 definidos; no se inició implementación masiva ni CRUD universal |

## Cambios comprobados

- SHA-256 en cargas Files ordinarias; preservación de metadatos/ACL ante un fallo de eliminación remota, para permitir reintento.
- La búsqueda legacy aplica Files ACL y filtros antes del ranking/límite. El aviso de pendientes solo considera ese conjunto autorizado y revisiones actuales. Cursor cifrado ligado a todos los filtros. Una prueba PostgreSQL con 122 privados alternados recuperó 61 autorizados en páginas 50+11 sin revelar pendientes ajenos.
- Fuentes estructuradas conservan el parser del original aunque exista un índice textual. Las lecturas retenidas usan un contexto fresco por petición, sin permisos compartidos entre peticiones ni doble recorrido redundante del grafo inmutable.
- Vistas summary, differences, evidence y full; exportación paginada. Las evidencias exactas, de frase y de texto identifican OCR como texto reconocido, nunca validación física.
- `search_start.continuationResultId` conserva propietario, grant, empresa, TTL, términos, filtros y opciones. Revalida el snapshot y avanza por keyset. El tramo final no se presenta como resultado global de todos los tramos. Prueba MCP HTTP/PostgreSQL: 1,205 IDs sin pérdidas/duplicados; términos cambiados y otro grant rechazados.
- La lista de módulos ya leída se reutiliza al calcular deshabilitados; permanecen los bloqueos por empresa y activaciones PENDING/HELD/FAILED. No se elevó el presupuesto SQL de Inventarios.

## Storage y OCR reales

El laboratorio reutilizó imágenes existentes de PostgreSQL 18, Supabase Storage API 1.74.0 y el content worker. Storage usó un volumen ext4 privado porque su backend requiere atributos extendidos. No se construyeron imágenes ni se descargaron modelos. La API Windows de Docker seguía sin responder; el motor Linux se usó mediante su socket existente, sin abrir Docker por TCP ni reiniciar servicios compartidos.

Se comprobaron cargas/lecturas reales, bucket privado contra acceso anónimo, hashes, originales vinculados a Inventarios con aprobación web, replay concurrente, rollback y compensación tras fallar la segunda carga, reintento, eliminación autorizada y recuperación. Un guardado WOPI conservó bytes/hashes de revisiones 1 y 2 e invalidó la fuente anterior; la baja de Office conserva versiones para recuperación. El discovery de Collabora fue fixture: no se certifica el editor gráfico. Files rechazó 10 MiB+1 antes de Storage/parser sin crear metadatos.

El análisis temporal MCP de un original real no indexado recorrió sources_analyze → Storage temporal → worker → source_read con geometría → source_release. Se verificaron expiración, eliminación de objeto/fila y rechazo de otra sesión. La importación permanente de la prueba sustituyó solo la frontera de descarga externa por una lectura real de Storage; no se presenta como transferencia de adjuntos desde ChatGPT. El downloader HTTPS conserva sus pruebas adversariales independientes.

| Formatos/casos | Evidencia efectiva |
| --- | --- |
| JPEG, PNG, WebP, TIFF, AVIF | Storage/cola/worker/publicación/MCP reales |
| HEIC, HEIC rotado y multimagen | Fixtures sintéticos conocidos por la misma cola; no se extrapola a todo archivo HEIF |
| PDF digital, escaneado y mixto | Texto digital y OCR por página conservados |
| Etiquetas pequeñas, rotación, varias series, baja calidad, vacía y duplicados | Resultado observado contra verdad controlada; no es certificación de cualquier condición óptica |
| CSV, TSV, XLSX, DOCX, PPTX, texto/Markdown, JSON, XML, ZIP digital acotado | Parsers aislados con bytes reales; CSV/XLSX también por Storage/MCP |
| XLS binario, ZIP con fotografías/documentos que necesitan OCR, ZIP anidado | No compatibles en este intake |
| PDF mayor, Excel extenso, CSV mayor de 10,000 filas, audio/video adjunto | No certificados fuera de límites; no se elevó memoria/tiempo para aceptarlos |

## Aceptación y rendimiento

165 series concordaron entre PDF y CSV: 160 pantallas de 55 pulgadas y cinco de 75. Se enumeraron 300 fotografías: 285 procesadas, cinco fallidas, cinco no compatibles y cinco pendientes. Hay 20 grupos SHA de duplicados y cuatro fotografías con varias etiquetas. Solo estas cuatro se sustituyeron y reprocesaron al ampliar V2; el resto reutilizó su OCR.

Hubo una recuperación del fixture: aceptaba un heartbeat antiguo y cuatro cargas no se admitieron inicialmente. Se encolaron mediante el servicio autorizado real y se corrigió el fixture para exigir un heartbeat posterior al arranque. No se sembraron resultados OCR. Las cinco pendientes se difirieron y restauraron mediante cleanup. El segundo informe no aumentó los intentos OCR.

Contra la verdad raster: 173 hits literales correctos, cinco falsos positivos, precisión 97.19%, recall de claves literales procesables 149/150 (99.33%) y un falso negativo. El informe de Runly muestra 154 series encontradas, una posible y diez no verificables; no se ocultan los falsos positivos detrás de ese total. Factura/CSV no cuentan como evidencia fotográfica. El JSON de filas conserva valores originales y evaluación sintética independiente. Sus enlaces relativos se comprobaron con el laboratorio activo; tras retirarlo no son URLs vivas del piloto.

| Diez operaciones de búsqueda/reporte | Baseline | Actual |
| --- | ---: | ---: |
| SQL | 890 | 511 |
| Latencia | 2,686 ms | 843 ms |
| Respuestas completas parseadas | 383,892 B | 413,449 B |

SQL bajó 42.58%, por debajo del objetivo del 70%; latencia bajó 68.62%. La respuesta completa creció 7.70% al incluir evidencia más rica: no se declara optimizado ese modo. Las consultas aún incluyen grants, membresías/roles, módulos, ACL, revisiones y dependencias comprobados por petición. No se conservan permisos entre peticiones para alcanzar un objetivo numérico. Son medidas locales, no SLA ni carga sostenida.

Con originales CSV reales, 1,000 identificadores tardaron 1,308 ms; 10,000, 8,805 ms en diez lotes de 1,000. El reporte único de 10,000 se rechazó por presupuesto. Cada lote declara EXPECTED_BATCH; no se afirma un agregado global de inesperados. Dos lectores concurrentes pasaron y los resúmenes midieron 533–558 bytes. La escala no mide throughput OCR.

## Seguridad y privacidad

[Clasificación individual de 55 advisories](RUNLY_MCP_M05C_SECURITY.json), incluidos baseline y hallazgos posteriores. Actualizaciones dirigidas: CSV 7.0.2, XML 5.12.1, Hono adapter 2.1.6, DOMPurify 3.5.1, fast-uri 3.1.9, cross-spawn 7.1.2, unzipper 0.12.5, mysql2 3.23.1 y tar 7.5.21. Se descartó tar 8 porque rompe la API stream de node-pre-gyp. Tar 7.5.21 corrige el crítico; sus advisories que requieren 8 siguen abiertos. El backport Fabric compilado desde el mismo alias de Vite pasó benign SVG y ataques id/gradient/pattern/image; eso no certifica todo Studio.

El audit final conserva 22 altos, cinco moderados y uno bajo: principalmente instalador Canvas/tar, Studio y herramientas transitivas. No se aceptan por ser preexistentes. No se hizo un nuevo escaneo de imágenes ni del historial Git; producción no queda autorizada.

Los 27 hallazgos iniciales de privacidad fueron revisados: se retiraron siete literales innecesarios; veinte aserciones de clases de red permanecen ligadas a diez líneas exactas en [registro de fixtures](../../scripts/privacy-security-fixtures.json). Cualquier edición o dato nuevo pierde la excepción.

Gitleaks 8.30.1 se obtuvo de la release oficial verificando digest GitHub y checksum del publicador. Se revisaron 80 falsos positivos: 34 valores de vectores criptográficos, 13 bindings decodificados de grants sintéticos, 16 hashes de diff, seis IDs de idempotencia, tres secretos ficticios offline, una preferencia local y siete digests/comandos de evidencias. [Registro sin valores secretos](../../scripts/secret-scan-fixtures.json). Las excepciones conservan reglas upstream y ligan archivo/regla/huella de línea; la proyección de grant solo cubre su binding exacto, incluyendo el vector negativo v0. Una línea de digest de código puede renovarse únicamente si coincide con SHA-256 del archivo concreto en el snapshot. No se excluyen archivos completos, carpetas, JWTs ni rangos de red.

Las pruebas con Gitleaks real rechazan claves nuevas, líneas modificadas, copias en otros archivos y digests falsos; cubren CRLF y decodificación. `check:privacy`, `check:secrets` y política de dependencias pasan. El escaneo cubre el árbol versionable actual, no una auditoría histórica de credenciales.

## Límites y clientes

| Límite | Origen / tratamiento |
| --- | --- |
| 5 archivos | Schema/política Runly; no se atribuye a una restricción universal del cliente |
| 10 MiB/archivo, 30 MiB/lote | Files/intake/parser; mínimo adicional con política Content Intelligence |
| 1,000/cohorte | Snapshot/búsqueda; continuación implementada sin elevar el límite |
| 45 minutos, 16 objetos/usuario, 128/empresa | Retención y cuotas Runly; liberar resultados y limpiar expirados |
| 10,000 filas | Presupuesto técnico/contrato; conciliación por lotes y futura lectura incremental |

Una política configurable por instancia debe anunciar límites efectivos, conservar techos seguros y alinear Files/intake/worker. No hay un ajuste del cliente que levante límites del servidor. Jobs persistentes futuros requieren ACL/revocación, cancelación, reanudación, cuotas y limpieza. XLS, ZIP con OCR y CSV streaming necesitan implementaciones/pruebas específicas antes de anunciar soporte.

| Cliente | Estado comprobado |
| --- | --- |
| SDK oficial HTTP | Análisis, búsqueda, conciliación, fuentes, revalidación y aprobación; APTO local |
| Inspector 2.11.0 | DCR, PKCE, consentimiento, tokens, herramientas y llamadas reales; APTO local |
| Runly Aero actual | whoami/empresas reales; 67 herramientas y scopes Files presentes; cuatro nuevas ausentes |
| ChatGPT en piloto | NO CERTIFICADO; falta despliegue, catálogo administrado actualizado y transferencia real |
| Claude web/desktop, custom remote | NO CERTIFICADO en cuenta; [su documentación excluye file transfers en custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| Claude Code / otros clientes | Compatibilidad depende del cliente; no se certifica una cuenta no utilizada |

Para Claude custom remote: subir en Runly, obtener el ID autorizado y usar sources_analyze.fileIds; mismos OAuth/ACL y aprobaciones. No se aceptan rutas locales ni se relaja SSRF. Para ChatGPT, [fileParams debe declarar el argumento superior files](https://developers.openai.com/plugins/reference); declararlo y pasar Inspector no prueba una transferencia comercial. El paquete Aero V6 es App-backed y solo contiene referencia/presentación: editar plugin.json no actualiza su servidor, allowlist ni schemas administrados. La conexión actual no se modificó.

## M06–M09 y A05

| Adaptador | Reutilización y gate siguiente |
| --- | --- |
| Inventarios | Servicio de dominio, scope de áreas, propiedades/tipado, adjuntos; propuestas para altas/actualizaciones/importaciones |
| Compras | Workflow/capabilities de expedientes y documentos; conciliación y adjuntos mediante el servicio, no tablas directas |
| Vehículos | Servicio Fleet, permisos por documento/registro; OCR como evidencia y acciones con aprobación |
| RME3 | Registry/manifest y rutas del módulo; propiedades, relaciones y acciones declaradas; resolver A05 antes de ampliar escrituras |
| Otros nativos | Registro de capacidades versionado, consultas estructuradas y deep search autorizada; adaptador por dominio |

A05 sigue abierto: domain-runtime envuelve propuesta/recibo en una transacción Serializable, pero module-actions llama invokeModule y route-loader despacha un router que conserva sus propias dependencias. Esa interfaz no propaga el cliente transaccional al servicio del módulo. Agregar una variable de contexto no garantiza que una factory ya creada use ese cliente. Una ruta puede haber confirmado su efecto y fallar después el recibo MCP; reintentar la transacción exterior no vuelve atómico ese efecto.

Gate previo a escrituras universales: comando durable aprobado con fingerprint estable; ejecución de dominio idempotente; resultado/recibo/outbox en la misma unidad de commit, o un protocolo de recuperación explícito para el servicio externo. Reutilizar mecanismos de dominio existentes, sin segundo CRUD. Verificar fallos entre efecto/recibo, caída tras commit, concurrencia, replay, revocación y compensación antes de ampliar M06–M09. No se implementaron escrituras universales en esta fase.

## Evidencias, commits y recursos

Pruebas: 40 dirigidas MCP, 201 de regresión con Inspector sin omisiones, 12 de privacidad/Gitleaks, seis verticales PostgreSQL/Storage/worker, parser/downloader y compatibilidad tar. Los detalles y límites están en los JSON enlazados. CI remota y cuenta comercial no ejecutadas; no hubo push.

Commits propios M05-C: `cf9252fbb`, `babe1484a`, `04ab9aaf6`, `1929e019e`, `e87a99f23`, `4cb71493f`, `b353534c2`, `069d0d258`, `7eb6e91db`, `5a4a736f4`. Se preservaron el delta ajeno de Immer del lockfile, el artefacto Bump eliminado por otra sesión y los commits/ediciones MirAI concurrentes. El candidato no debe construirse desde el working tree mezclado.

[Recursos y cierre](RUNLY_MCP_M05C_RESOURCES.json): dos contenedores base, un volumen ext4 y una red retirados al cierre; workers temporales retirados por sus finally; inventario final propio en cero y puentes cerrados. No se construyeron imágenes ni descargaron modelos ni se purgaron capas compartidas. Los 5,620,911 bytes de objetos y 36,714,175 bytes lógicos de base previos a la retirada no equivalen a espacio recuperado por Windows. No se compactó VHDX. Solo se conservan evidencias finales sintéticas y configuración operativa mínima privada para el piloto.

Dictámenes independientes: motor, Storage, OCR, búsqueda y conciliación APTO CON LIMITACIONES; seguridad APTO CON LIMITACIONES para revisión aislada; regresión local APTO; ChatGPT, Claude e instancia piloto NO CERTIFICADOS; producción NO APTO. La autorización pendiente se solicita únicamente para el piloto acotado del procedimiento, nunca como aprobación de producción.
