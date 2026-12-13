# Runly MCP M05-C â€” registro de certificaciÃ³n

Inicio: 2026-12-12, base local `c4bc321f8`, main. Trabajo en curso; ninguna publicaciÃ³n ni actualizaciÃ³n de conexiÃ³n autorizada por este documento.

## C01: baseline y coordinaciÃ³n

Los commits propios M01â€“M05 estÃ¡n en main. No hay commits posteriores al SHA base al comenzar C01. Los commits concurrentes anteriores corresponden a POS/runtime/cantidades; no modifican los archivos de inteligencia. Se preservan el cambio ajeno de peer bindings Immer en pnpm-lock.yaml y los artefactos POS. No se crean ramas, clones, worktrees ni PR.

Se reutilizan los documentos M00 y las cuatro evidencias JSON de M01â€“M05. Permanecen vÃ¡lidas como evidencia acotada, no como certificaciÃ³n Storage/cola/clientes: 36 pruebas dirigidas, tres PostgreSQL/SDK y siete formatos offline. Las suites funcionales se repetirÃ¡n solo por cambios, para medir optimizaciÃ³n o para cubrir los lÃ­mites que antes eran dobles.

Docker: API Windows no responde al chequeo con timeout; WSL y el motor Linux responden. No se reiniciaron servicios ni se tocaron contenedores ajenos. Dos contenedores compartidos estÃ¡n activos; los recursos antiguos detenidos tampoco se modifican. El transporte de laboratorio usa el socket local del motor y puentes de bytes TCP ligados exclusivamente a loopback para servicios propios; no abre una API Docker de red.

CorrecciÃ³n del inventario anterior: una consulta filtrada de imÃ¡genes no detectÃ³ Storage. El listado completo sÃ­ contiene imÃ¡genes existentes de Storage API v1.74.0 y v1.60.4, PostgreSQL 18 y el worker. Se usa v1.74.0, sin pulls/builds ni descarga de modelos. El compose oficial consultado actualmente referencia una versiÃ³n posterior; la certificaciÃ³n local deberÃ¡ indicar la versiÃ³n realmente ejecutada.

Laboratorio Ãºnico y aislado: PostgreSQL, Storage API con backend de archivos real, red propia y tmpfs acotados; worker existente se incorpora despuÃ©s. No se inicia otra instancia completa del ERP. La base es nueva, solo sintÃ©tica; ninguna credencial o direcciÃ³n operativa se incorpora a Git. Labels de propietario, finalidad, SHA y caducidad; logs rotados; registro privado de recursos dentro de .git. Cleanup valida propiedad y ausencia.

Presupuesto: hasta 4 GiB de almacenamiento adicional, menos de 1.5 GiB de tmpfs y aproximadamente 2.25 GiB de memoria agregada. Libre inicial Windows: C 410,783,473,664 bytes; D 350,502,907,904. Health de Storage: HTTP 200; creaciÃ³n real de bucket mediante el SDK: correcta. No se interpreta health como certificaciÃ³n funcional completa.

## C08: inspecciÃ³n de cliente real

La conexiÃ³n real Runly Aero responde a whoami y descubrimiento de empresas. Tiene files:read y files:write, ademÃ¡s de scopes de mÃ³dulos. No se consultaron archivos privados ni se escribiÃ³ en empresas operativas. Los identificadores, URL y detalles de la cuenta quedan fuera del repositorio.

El catÃ¡logo de herramientas disponible en esta conversaciÃ³n tiene los 67 nombres previos; faltan las cuatro herramientas nuevas. El paquete privado V6, versiÃ³n 1.0.0, es App-backed: contiene solo la referencia de App y su presentaciÃ³n. No contiene MCP server, allowlist ni schemas editables dentro del paquete. Cambiar su descripciÃ³n no publicarÃ­a las herramientas nuevas. La configuraciÃ³n administrada de la App debe refrescarse contra el servidor piloto actualizado; no se ha hecho esa modificaciÃ³n.

El propietario indicÃ³ un piloto HTTPS existente. Health y metadata OAuth responden HTTP 200; MCP sin token responde 401. La conexiÃ³n actual y el piloto son recursos distintos: no se transfieren tokens entre ellos. Pendientes autenticaciÃ³n propia del piloto, elecciÃ³n de empresa sintÃ©tica, revisiÃ³n de los cambios y autorizaciÃ³n cuando corresponda. Este resultado no certifica transferencia de archivos ni las operaciones nuevas desde ChatGPT.

## Gates en curso

C02: clasificar privacidad y cada advisory con rutas instaladas, corregir exposiciÃ³n y coordinar cambios compartidos. C03â€“C05: Storage/cola/worker/aceptaciÃ³n reales, sin publicaciones OCR sembradas. C06â€“C07: perfil SQL, respuestas compactas y continuaciÃ³n segura. C09â€“C10: cliente independiente, Claude y regresiÃ³n funcional completa. C11: piloto reproducible y reversiÃ³n, sin publicar. C12: plan de adaptadores y gate A05, sin implementaciÃ³n masiva.

Dictamen inicial: baseline APTO CON LIMITACIONES; Storage, OCR conjunto, seguridad, regresiÃ³n, clientes, piloto y producciÃ³n NO CERTIFICADOS mientras no exista evidencia correspondiente.

## C02-A: privacidad

Se revisaron las 27 coincidencias y sus lÃ­neas fuente: son direcciones sintÃ©ticas de fixtures de seguridad/dispositivos y un placeholder, no evidencia de 27 servidores reales. No se aceptaron por ser preexistentes. Se retiraron siete literales innecesarios: seis se sustituyeron por RFC 5737 en pruebas que solo validan campos/redacciÃ³n/clasificaciÃ³n; el placeholder usa texto descriptivo. La prueba de redacciÃ³n conserva la comprobaciÃ³n del nuevo valor.

Las otras veinte coincidencias ejercitan clases de red: aceptaciÃ³n RFC 1918, rechazo pÃºblico/link-local, mezcla DNS y denegaciÃ³n antes del envÃ­o. Sustituirlas por RFC 5737 romperÃ­a esa cobertura. Diez lÃ­neas exactas de cinco archivos quedaron registradas por archivo y SHA-256 en `scripts/privacy-security-fixtures.json`, con motivo de revisiÃ³n. La excepciÃ³n solo afecta IPv4 de esas lÃ­neas inmutables; no permite otro archivo, otra lÃ­nea, una direcciÃ³n aÃ±adida, secretos ni direcciones nuevas dentro del mismo archivo.

| Componente | Hallazgos iniciales | Tratamiento |
| --- | ---: | --- |
| VerificaciÃ³n de plantillas API | 1 | DirecciÃ³n documental en payload rechazado |
| Laboratorios Device Hub/labels | 4 | Aserciones adversariales exactas registradas |
| Evidencia de dispositivos | 2 | DirecciÃ³n documental y aserciÃ³n de redacciÃ³n actualizada |
| PolÃ­tica de red device_registry | 12 | Aserciones exactas de clases de red registradas |
| Drawer/upgrade fixtures | 4 | ConfiguraciÃ³n LAN sintÃ©tica exacta registrada |
| ClasificaciÃ³n de impresora | 1 | DirecciÃ³n documental, sin cambio de regla |
| Placeholder de UI | 1 | DescripciÃ³n en espaÃ±ol |
| ImportaciÃ³n de plantillas local-identity | 2 | Direcciones documentales en campos prohibidos |

Pruebas: 19/19 del escÃ¡ner y plantillas; incluyen rechazo de editar o ampliar una lÃ­nea revisada y conservaciÃ³n de los gates de credenciales/dominios. `pnpm check:privacy`: 9,623 archivos, cero hallazgos. No se repitieron laboratorios de dispositivos por estos cambios de fixtures/placeholder. El control de secretos completo y las dependencias tienen dictÃ¡menes separados; pasar este escÃ¡ner no certifica toda la seguridad.

## C03–C06: aceptación real y primeras correcciones

`RUNLY_MCP_M05C_ACCEPTANCE.json` registra el flujo PostgreSQL ? Supabase Storage API 1.74.0 ? cola API ? worker existente ? MCP HTTP SDK. Los originales se subieron por Files, se descargaron de Storage y se comprobó SHA-256; el acceso anónimo al bucket privado fue rechazado. Las publicaciones OCR proceden del worker, nunca de fixtures insertados. La aceptación reanudó trabajos pendientes después de un primer límite temporal; el tiempo de espera de esa reanudación no representa el tiempo total del corpus.

Resultado: 165 filas PDF/CSV concordantes (160 de 55 y cinco de 75), 300 imágenes enumeradas, 285 procesadas, cinco fallidas, cinco no compatibles y cinco pendientes. Las lecturas repetidas no aumentaron los intentos de OCR; revocar la membresía impidió leer el resultado retenido. La evidencia continúa declarando PROCESSING_INCOMPLETE. Frente al texto dibujado: 169 aciertos y cinco falsos positivos literales; precisión 97.13%, cobertura de claves literales procesables 149/150. Una coincidencia OCR acredita texto extraído, no validación física del equipo.

Correcciones: checksum en cargas ordinarias; conservar el parser estructurado al analizar CSV/XLSX/JSON/XML aunque ya exista índice textual; revalidar permisos actuales al entregar resultados sin recorrer dos veces el mismo grafo inmutable. Vistas summary/differences/evidence/full evitan entregar filas completas cuando no se requieren. Palabras comunes ajenas a la consulta ya no producen MATCH_LIMIT espurio. Cinco pruebas dirigidas de matching/transporte pasan, incluyendo revocación y proyección compacta.

El reporte completo midió 508 consultas SQL para ocho llamadas MCP; todavía no demuestra la reducción objetivo de 70% frente al baseline de 890 consultas para diez llamadas. No se declara aprobado ese gate. El backend file de Storage necesitó atributos extendidos: se reemplazó su tmpfs por un volumen ext4 temporal, etiquetado y exclusivo. No se construyeron imágenes ni se descargaron modelos.

## C02-B: búsqueda legacy y aislamiento

La búsqueda aplica la política Files existente y los filtros de carpeta/tipo/módulo/workspace/record antes del ranking y del límite. El aviso de pendientes solo considera archivos actuales de ese mismo conjunto autorizado. El cursor cifrado incorpora todos esos filtros y el límite. Se conserva la comprobación actual de acceso antes de entregar texto. El conjunto autorizado tiene un límite explícito de 50,000 IDs: se rechaza con 422 y se solicita acotar, sin declarar agotado el corpus.

Una prueba dirigida con PostgreSQL real y 122 archivos privados alternados recuperó las 61 filas autorizadas en páginas de 50+11, sin duplicados; un trabajo pendiente invisible no cambió el aviso. Cambiar siete filtros invalidó el cursor. Son placeholders de metadatos para probar autorización, sin publicaciones OCR sembradas. El bootstrap usa el preámbulo real de migración de atlas_unaccent, omitido por schema push. Las fixtures reducidas antiguas de Content Intelligence requieren incorporar sus tablas ACL antes de repetir su suite; este resultado no certifica esa regresión completa.

## C06–C07: revalidación y continuación

Las lecturas retenidas crean un único contexto de autorización fresco; no reutilizan permisos de otra petición. El descubrimiento reutiliza dentro de ese contexto la lista de módulos ya autorizada. Las fuentes estructuradas inmutables no vuelven a consultar dos veces el archivo cuando no hay E/S externa intermedia. Un perfil dirigido del mismo resumen pasó de 51 a 32 consultas y devolvió menos de 1 KiB; falta medir el flujo completo comparable.

search_start acepta continuationResultId del resultado anterior. El identificador está ligado al propietario, grant, empresa, TTL, términos, filtros y opciones. La continuación valida el snapshot anterior y avanza mediante keyset por UUID; no amplía el límite de 1,000 archivos por tramo ni declara que un tramo final represente todo el corpus. Los cambios entre tramos requieren reiniciar cuando invalidan el snapshot. No se mantiene un snapshot transaccional global entre peticiones.

Prueba con PostgreSQL y MCP HTTP SDK: 1,205 archivos autorizados enumerados en tramos 1,000+205, sin duplicados ni pérdidas; un término situado en el último archivo fue encontrado. Cambiar los términos rechazó la continuación; otro grant no pudo leer el resultado. Se liberaron ambos resultados. Son fixtures de metadatos, no certificación OCR de 1,205 originales.

## C02-C: dependencias

`RUNLY_MCP_M05C_SECURITY.json` clasifica individualmente 55 advisories del baseline y la revisión posterior, con rutas, versiones, exposición, responsable, solución y riesgo. El audit actual del lockfile devuelve cero críticos, 22 altos, cinco moderados y uno bajo. La reducción previa a nueve advisories usaba tar 8; se descartó porque su API rompe la extracción stream de node-pre-gyp. El resultado final conserva esos riesgos abiertos, no los oculta mediante ese override incompatible.

Actualizaciones dirigidas: CSV 7.0.2, XML 5.12.1, adaptador Hono 2.1.6; overrides DOMPurify 3.5.1, fast-uri 3.1.9, cross-spawn 7.1.2, unzipper 0.12.5, mysql2 3.23.1 y tar 7.5.21. Tar 7.5.21 corrige el advisory crítico; los advisories que requieren tar 8 permanecen abiertos en el instalador nativo opcional de Canvas. No es el parser ZIP de MCP, pero no se considera aceptable por ser preexistente. Fabric tiene un backport existente; su mera presencia tampoco equivale a certificación. Image-size, deepmerge-ts, UUID, glob y KaTeX requieren validación específica de sus consumidores antes de saltos mayores.

Se ejecutaron cinco pruebas de extracción real CSV/XML/XLSX/PDF/Office/ZIP, seis de importación original/downloader, doce de URI/AJV y HTTP estático protegido y una de compatibilidad real de tar stream/strip/onentry. ExcelJS escribió y leyó un XLSX sintético. Se instaló solo el cierre incremental API/Desktop con scripts desactivados, sin builds ni descarga de modelos; se añadió al cache el paquete pequeño tar 8 para diagnosticar compatibilidad y no se incluyó en el lockfile final. Los cambios ajenos de peers Immer permanecen fuera del índice Git. Privacidad global: cero hallazgos; seguridad integral y escaneo de imágenes siguen pendientes.

## C10: regresión corregida

La regresión se ejecutó en una base temporal separada sobre el PostgreSQL aislado existente, retirada en finally, sin otro contenedor. Resultado: 201 pruebas, 199 aprobadas, cero fallos, dos omitidas (Inspector requiere opt-in). Incluye dominios nativos, consultas, prepare/commit, rechazos, caducidad, archivos, concurrencia, aprobaciones e idempotencia; no solo inventario de nombres. Evidencia agregada: RUNLY_MCP_M05C_LEGACY.json.

Las causas eran concretas: fixtures sin migraciones de subpáginas/shares de Notas, superficie Home de Chat y colecciones de Studio; falta del hub real de Documentos; entradas incompletas de consultas; selección LMS que podía devolver una evaluación; expectativa fija de versión Studio 7 cuando el contrato actual es 8. Se conservaron las operaciones incrementales v7 probadas y se verifica la versión anunciada mediante su constante actual. La acción sobre un módulo personalizado ausente comprueba explícitamente rechazo not_found; no pretende certificar una escritura RME3 positiva.

Inventarios vuelve a 15 consultas frente al límite de 15: la lista de módulos ya leída se proporciona al cálculo de deshabilitados, conservando tanto la denegación por empresa como las activaciones PENDING/HELD/FAILED. No se elevó el presupuesto. El runner reproduce el bootstrap SQL de funciones que Prisma db push no instala.

## C03–C04: ciclo de vida y matriz del worker

Evidencias: RUNLY_MCP_M05C_STORAGE.json y RUNLY_MCP_M05C_FORMATS.json. Storage real verificó tres originales vinculados a Inventarios con aprobación web, hashes, replay concurrente sin duplicados, rollback de DB y eliminación del primer objeto cuando la segunda carga falla, más un reintento exitoso. El adaptador de descarga externo de esa prueba lee el original desde Storage real: no se presenta como transferencia comercial HTTPS desde ChatGPT. La política adversarial del downloader conserva su suite independiente.

Se corrigió la eliminación de Files: ante fallo remoto se responde 503 y se conservan metadatos y ACL para reintentar. Antes borraba la fila y podía dejar un objeto sin referencia. La prueba confirma la conservación y el reintento exitoso. La expiración temporal elimina objeto y fila; otra sesión no puede leer el trabajo. El guardado WOPI real contra DB/Storage conserva los bytes y SHA de revisiones 1 y 2, invalida una fuente retenida y conserva versiones de recuperación al deshabilitar el archivo. Solo el discovery de Collabora es fixture; no se certifica el editor gráfico. Files rechaza 10 MiB+1 antes de Storage/parser sin crear una fila.

La matriz de cola real incluye JPEG, PNG, WebP, TIFF, AVIF, HEIC, HEIC rotado/multimagen, rotación PNG, etiqueta pequeña, baja calidad, imagen vacía y PDF digital, escaneado y mixto. Se leyó el resultado del worker mediante content_read, con palabras y referencias; no se sembró OCR. Los casos controlados no degradados reconocieron las claves dibujadas. La baja calidad registra reconocimiento observado sin asumir acierto. Se verificaron duplicados SHA, reindexación histórica con aprobación y replay, y procesamiento temporal con limpieza real. Una reanudación reutilizó publicaciones válidas después de corregir una aserción de cleanup, sin repetir la matriz OCR completa. Los originales/evidencias sintéticos del laboratorio permanecen solo hasta su retirada final.

## C05–C07: aceptación V2 y escala medida

La aceptación final incluye cuatro fotografías con varias etiquetas (dos originales y sus duplicados), 20 grupos SHA de duplicados, cinco ambiguas, cinco pendientes, cinco fallidas y cinco no compatibles. Solo se sustituyeron y reprocesaron esas cuatro imágenes. Se recuperaron cuatro admisiones mediante el servicio autorizado real después de detectar que el fixture había aceptado un heartbeat antiguo; se corrigió el fixture para exigir un heartbeat posterior al arranque. No se insertaron resultados OCR. Las cinco pendientes se difirieron temporalmente y su disponibilidad original se restauró al retirar el worker, también mediante cleanup.

Con la verdad raster conocida: 173 hits literales correctos, cinco falsos positivos, precisión 97.19%, recall de claves literales procesables 149/150 (99.33%). El informe encuentra 154 series, una posible y diez no verificables. Esa diferencia ilustra los falsos positivos y no se presenta como validación física. La segunda consulta reutilizó el OCR sin aumentar intentos. Los bytes completos y los enlaces por fotografía se recuperaron mediante páginas MCP.

Comparación del mismo conjunto de diez operaciones (búsqueda, conciliación, páginas, estado, exportación y lote): baseline 890 SQL / 2,686 ms / 383,892 bytes; actual 511 SQL / 843 ms / 413,449 bytes. Reducción SQL 42.58%, no 70%; latencia 68.62% menor. El modo completo creció 7.70% por evidencia más rica; no se declara una mejora de contexto para ese modo. Los modos compactos resuelven la demanda de resumen sin enviar las filas completas. Continúan dominando las comprobaciones independientes de grants, membresías, roles, módulos y dependencias por petición; no se retienen permisos entre peticiones para alcanzar un número objetivo. Los tiempos son de laboratorio local, no un SLA ni una prueba de carga sostenida.

RUNLY_MCP_M05C_SCALE.json mide 1,000 y 10,000 identificadores con originales CSV en Storage, parsers aislados y MCP HTTP. 1,000: reporte completo; 10,000: el reporte único se rechaza por presupuesto y se completan diez lotes de 1,000 mediante expectedOffset/expectedLimit, sin elevar memoria/cuotas. Cada lote declara EXPECTED_BATCH; no se afirma un agregado global de filas inesperadas. Se verificaron dos lectores concurrentes y resúmenes de menos de 600 bytes. Esta prueba no mide throughput OCR ni CPU de producción.

### Revisión de límites

| Límite | Origen actual | Estrategia |
| --- | --- | --- |
| 5 archivos | Schema/política Runly, no restricción universal del cliente demostrada | Continuar lotes; no multiplicar adjuntos por petición |
| 10 MiB/archivo | Files, intake MCP y presupuesto de parser; además mínimo con policy Content Intelligence | Política por instancia puede reducir; aumentar requiere pruebas y alinear Files/intake/worker |
| 30 MiB/lote | Presupuesto agregado Runly | Acumular bytes reales; rechazar antes de expansión |
| 1,000 archivos/cohorte | Presupuesto de snapshot/búsqueda | Continuación ligada a propietario/grant/filtros ya implementada |
| 45 min TTL | Retención temporal Runly | Expiración y cleanup; renovar permisos, no extender automáticamente al leer |
| 16 objetos/usuario, 128/empresa | Cuota de resultados Runly con bloqueo | Liberar resultados; separar cupos persistentes futuros con aprobación |
| 10,000 filas | Presupuesto técnico/parser/contrato | Comparación por lotes; grandes CSV requieren lectura incremental futura |

Una configuración futura por instancia debe anunciar sus límites efectivos en capabilities, conservar techos seguros y reducirlos cuando la política local sea menor. No hay un ajuste mágico del cliente que levante los límites del servidor. Los jobs persistentes opcionales necesitan ACL/revocación actuales, cancelación, reanudación, cuotas y limpieza; no se convierten los handles de 45 minutos en almacenamiento empresarial.

XLS binario sigue no compatible. ZIP con fotografías o documentos escaneados sigue no compatible en este intake; requiere jobs hijos del worker, cuota descomprimida, profundidad y procedencia por entrada, sin extracción libre al filesystem. PDF mayor y Excel de hojas extensas conservan los límites actuales y una respuesta parcial explícita; no se declaran certificados fuera de los tamaños/páginas probados. CSV masivo requiere un parser streaming autorizado y offsets estables antes de admitir más de 10,000 filas.
