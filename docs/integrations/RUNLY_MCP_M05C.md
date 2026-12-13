# Runly MCP M05-C ‚Äî registro de certificaci√≥n

Inicio: 2026-12-12, base local `c4bc321f8`, main. Trabajo en curso; ninguna publicaci√≥n ni actualizaci√≥n de conexi√≥n autorizada por este documento.

## C01: baseline y coordinaci√≥n

Los commits propios M01‚ÄìM05 est√°n en main. No hay commits posteriores al SHA base al comenzar C01. Los commits concurrentes anteriores corresponden a POS/runtime/cantidades; no modifican los archivos de inteligencia. Se preservan el cambio ajeno de peer bindings Immer en pnpm-lock.yaml y los artefactos POS. No se crean ramas, clones, worktrees ni PR.

Se reutilizan los documentos M00 y las cuatro evidencias JSON de M01‚ÄìM05. Permanecen v√°lidas como evidencia acotada, no como certificaci√≥n Storage/cola/clientes: 36 pruebas dirigidas, tres PostgreSQL/SDK y siete formatos offline. Las suites funcionales se repetir√°n solo por cambios, para medir optimizaci√≥n o para cubrir los l√≠mites que antes eran dobles.

Docker: API Windows no responde al chequeo con timeout; WSL y el motor Linux responden. No se reiniciaron servicios ni se tocaron contenedores ajenos. Dos contenedores compartidos est√°n activos; los recursos antiguos detenidos tampoco se modifican. El transporte de laboratorio usa el socket local del motor y puentes de bytes TCP ligados exclusivamente a loopback para servicios propios; no abre una API Docker de red.

Correcci√≥n del inventario anterior: una consulta filtrada de im√°genes no detect√≥ Storage. El listado completo s√≠ contiene im√°genes existentes de Storage API v1.74.0 y v1.60.4, PostgreSQL 18 y el worker. Se usa v1.74.0, sin pulls/builds ni descarga de modelos. El compose oficial consultado actualmente referencia una versi√≥n posterior; la certificaci√≥n local deber√° indicar la versi√≥n realmente ejecutada.

Laboratorio √∫nico y aislado: PostgreSQL, Storage API con backend de archivos real, red propia y tmpfs acotados; worker existente se incorpora despu√©s. No se inicia otra instancia completa del ERP. La base es nueva, solo sint√©tica; ninguna credencial o direcci√≥n operativa se incorpora a Git. Labels de propietario, finalidad, SHA y caducidad; logs rotados; registro privado de recursos dentro de .git. Cleanup valida propiedad y ausencia.

Presupuesto: hasta 4 GiB de almacenamiento adicional, menos de 1.5 GiB de tmpfs y aproximadamente 2.25 GiB de memoria agregada. Libre inicial Windows: C 410,783,473,664 bytes; D 350,502,907,904. Health de Storage: HTTP 200; creaci√≥n real de bucket mediante el SDK: correcta. No se interpreta health como certificaci√≥n funcional completa.

## C08: inspecci√≥n de cliente real

La conexi√≥n real Runly Aero responde a whoami y descubrimiento de empresas. Tiene files:read y files:write, adem√°s de scopes de m√≥dulos. No se consultaron archivos privados ni se escribi√≥ en empresas operativas. Los identificadores, URL y detalles de la cuenta quedan fuera del repositorio.

El cat√°logo de herramientas disponible en esta conversaci√≥n tiene los 67 nombres previos; faltan las cuatro herramientas nuevas. El paquete privado V6, versi√≥n 1.0.0, es App-backed: contiene solo la referencia de App y su presentaci√≥n. No contiene MCP server, allowlist ni schemas editables dentro del paquete. Cambiar su descripci√≥n no publicar√≠a las herramientas nuevas. La configuraci√≥n administrada de la App debe refrescarse contra el servidor piloto actualizado; no se ha hecho esa modificaci√≥n.

El propietario indic√≥ un piloto HTTPS existente. Health y metadata OAuth responden HTTP 200; MCP sin token responde 401. La conexi√≥n actual y el piloto son recursos distintos: no se transfieren tokens entre ellos. Pendientes autenticaci√≥n propia del piloto, elecci√≥n de empresa sint√©tica, revisi√≥n de los cambios y autorizaci√≥n cuando corresponda. Este resultado no certifica transferencia de archivos ni las operaciones nuevas desde ChatGPT.

## Gates en curso

C02: clasificar privacidad y cada advisory con rutas instaladas, corregir exposici√≥n y coordinar cambios compartidos. C03‚ÄìC05: Storage/cola/worker/aceptaci√≥n reales, sin publicaciones OCR sembradas. C06‚ÄìC07: perfil SQL, respuestas compactas y continuaci√≥n segura. C09‚ÄìC10: cliente independiente, Claude y regresi√≥n funcional completa. C11: piloto reproducible y reversi√≥n, sin publicar. C12: plan de adaptadores y gate A05, sin implementaci√≥n masiva.

Dictamen inicial: baseline APTO CON LIMITACIONES; Storage, OCR conjunto, seguridad, regresi√≥n, clientes, piloto y producci√≥n NO CERTIFICADOS mientras no exista evidencia correspondiente.

## C02-A: privacidad

Se revisaron las 27 coincidencias y sus l√≠neas fuente: son direcciones sint√©ticas de fixtures de seguridad/dispositivos y un placeholder, no evidencia de 27 servidores reales. No se aceptaron por ser preexistentes. Se retiraron siete literales innecesarios: seis se sustituyeron por RFC 5737 en pruebas que solo validan campos/redacci√≥n/clasificaci√≥n; el placeholder usa texto descriptivo. La prueba de redacci√≥n conserva la comprobaci√≥n del nuevo valor.

Las otras veinte coincidencias ejercitan clases de red: aceptaci√≥n RFC 1918, rechazo p√∫blico/link-local, mezcla DNS y denegaci√≥n antes del env√≠o. Sustituirlas por RFC 5737 romper√≠a esa cobertura. Diez l√≠neas exactas de cinco archivos quedaron registradas por archivo y SHA-256 en `scripts/privacy-security-fixtures.json`, con motivo de revisi√≥n. La excepci√≥n solo afecta IPv4 de esas l√≠neas inmutables; no permite otro archivo, otra l√≠nea, una direcci√≥n a√±adida, secretos ni direcciones nuevas dentro del mismo archivo.

| Componente | Hallazgos iniciales | Tratamiento |
| --- | ---: | --- |
| Verificaci√≥n de plantillas API | 1 | Direcci√≥n documental en payload rechazado |
| Laboratorios Device Hub/labels | 4 | Aserciones adversariales exactas registradas |
| Evidencia de dispositivos | 2 | Direcci√≥n documental y aserci√≥n de redacci√≥n actualizada |
| Pol√≠tica de red device_registry | 12 | Aserciones exactas de clases de red registradas |
| Drawer/upgrade fixtures | 4 | Configuraci√≥n LAN sint√©tica exacta registrada |
| Clasificaci√≥n de impresora | 1 | Direcci√≥n documental, sin cambio de regla |
| Placeholder de UI | 1 | Descripci√≥n en espa√±ol |
| Importaci√≥n de plantillas local-identity | 2 | Direcciones documentales en campos prohibidos |

Pruebas: 19/19 del esc√°ner y plantillas; incluyen rechazo de editar o ampliar una l√≠nea revisada y conservaci√≥n de los gates de credenciales/dominios. `pnpm check:privacy`: 9,623 archivos, cero hallazgos. No se repitieron laboratorios de dispositivos por estos cambios de fixtures/placeholder. El control de secretos completo y las dependencias tienen dict√°menes separados; pasar este esc√°ner no certifica toda la seguridad.

## C03ñC06: aceptaciÛn real y primeras correcciones

`RUNLY_MCP_M05C_ACCEPTANCE.json` registra el flujo PostgreSQL ? Supabase Storage API 1.74.0 ? cola API ? worker existente ? MCP HTTP SDK. Los originales se subieron por Files, se descargaron de Storage y se comprobÛ SHA-256; el acceso anÛnimo al bucket privado fue rechazado. Las publicaciones OCR proceden del worker, nunca de fixtures insertados. La aceptaciÛn reanudÛ trabajos pendientes despuÈs de un primer lÌmite temporal; el tiempo de espera de esa reanudaciÛn no representa el tiempo total del corpus.

Resultado: 165 filas PDF/CSV concordantes (160 de 55 y cinco de 75), 300 im·genes enumeradas, 285 procesadas, cinco fallidas, cinco no compatibles y cinco pendientes. Las lecturas repetidas no aumentaron los intentos de OCR; revocar la membresÌa impidiÛ leer el resultado retenido. La evidencia contin˙a declarando PROCESSING_INCOMPLETE. Frente al texto dibujado: 169 aciertos y cinco falsos positivos literales; precisiÛn 97.13%, cobertura de claves literales procesables 149/150. Una coincidencia OCR acredita texto extraÌdo, no validaciÛn fÌsica del equipo.

Correcciones: checksum en cargas ordinarias; conservar el parser estructurado al analizar CSV/XLSX/JSON/XML aunque ya exista Ìndice textual; revalidar permisos actuales al entregar resultados sin recorrer dos veces el mismo grafo inmutable. Vistas summary/differences/evidence/full evitan entregar filas completas cuando no se requieren. Palabras comunes ajenas a la consulta ya no producen MATCH_LIMIT espurio. Cinco pruebas dirigidas de matching/transporte pasan, incluyendo revocaciÛn y proyecciÛn compacta.

El reporte completo midiÛ 508 consultas SQL para ocho llamadas MCP; todavÌa no demuestra la reducciÛn objetivo de 70% frente al baseline de 890 consultas para diez llamadas. No se declara aprobado ese gate. El backend file de Storage necesitÛ atributos extendidos: se reemplazÛ su tmpfs por un volumen ext4 temporal, etiquetado y exclusivo. No se construyeron im·genes ni se descargaron modelos.

## C02-B: b˙squeda legacy y aislamiento

La b˙squeda aplica la polÌtica Files existente y los filtros de carpeta/tipo/mÛdulo/workspace/record antes del ranking y del lÌmite. El aviso de pendientes solo considera archivos actuales de ese mismo conjunto autorizado. El cursor cifrado incorpora todos esos filtros y el lÌmite. Se conserva la comprobaciÛn actual de acceso antes de entregar texto. El conjunto autorizado tiene un lÌmite explÌcito de 50,000 IDs: se rechaza con 422 y se solicita acotar, sin declarar agotado el corpus.

Una prueba dirigida con PostgreSQL real y 122 archivos privados alternados recuperÛ las 61 filas autorizadas en p·ginas de 50+11, sin duplicados; un trabajo pendiente invisible no cambiÛ el aviso. Cambiar siete filtros invalidÛ el cursor. Son placeholders de metadatos para probar autorizaciÛn, sin publicaciones OCR sembradas. El bootstrap usa el pre·mbulo real de migraciÛn de atlas_unaccent, omitido por schema push. Las fixtures reducidas antiguas de Content Intelligence requieren incorporar sus tablas ACL antes de repetir su suite; este resultado no certifica esa regresiÛn completa.

## C06ñC07: revalidaciÛn y continuaciÛn

Las lecturas retenidas crean un ˙nico contexto de autorizaciÛn fresco; no reutilizan permisos de otra peticiÛn. El descubrimiento reutiliza dentro de ese contexto la lista de mÛdulos ya autorizada. Las fuentes estructuradas inmutables no vuelven a consultar dos veces el archivo cuando no hay E/S externa intermedia. Un perfil dirigido del mismo resumen pasÛ de 51 a 32 consultas y devolviÛ menos de 1 KiB; falta medir el flujo completo comparable.

search_start acepta continuationResultId del resultado anterior. El identificador est· ligado al propietario, grant, empresa, TTL, tÈrminos, filtros y opciones. La continuaciÛn valida el snapshot anterior y avanza mediante keyset por UUID; no amplÌa el lÌmite de 1,000 archivos por tramo ni declara que un tramo final represente todo el corpus. Los cambios entre tramos requieren reiniciar cuando invalidan el snapshot. No se mantiene un snapshot transaccional global entre peticiones.

Prueba con PostgreSQL y MCP HTTP SDK: 1,205 archivos autorizados enumerados en tramos 1,000+205, sin duplicados ni pÈrdidas; un tÈrmino situado en el ˙ltimo archivo fue encontrado. Cambiar los tÈrminos rechazÛ la continuaciÛn; otro grant no pudo leer el resultado. Se liberaron ambos resultados. Son fixtures de metadatos, no certificaciÛn OCR de 1,205 originales.
