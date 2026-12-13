# Runly MCP M05-C — registro de certificación

Inicio: 2026-12-12, base local `c4bc321f8`, main. Trabajo en curso; ninguna publicación ni actualización de conexión autorizada por este documento.

## C01: baseline y coordinación

Los commits propios M01–M05 están en main. No hay commits posteriores al SHA base al comenzar C01. Los commits concurrentes anteriores corresponden a POS/runtime/cantidades; no modifican los archivos de inteligencia. Se preservan el cambio ajeno de peer bindings Immer en pnpm-lock.yaml y los artefactos POS. No se crean ramas, clones, worktrees ni PR.

Se reutilizan los documentos M00 y las cuatro evidencias JSON de M01–M05. Permanecen válidas como evidencia acotada, no como certificación Storage/cola/clientes: 36 pruebas dirigidas, tres PostgreSQL/SDK y siete formatos offline. Las suites funcionales se repetirán solo por cambios, para medir optimización o para cubrir los límites que antes eran dobles.

Docker: API Windows no responde al chequeo con timeout; WSL y el motor Linux responden. No se reiniciaron servicios ni se tocaron contenedores ajenos. Dos contenedores compartidos están activos; los recursos antiguos detenidos tampoco se modifican. El transporte de laboratorio usa el socket local del motor y puentes de bytes TCP ligados exclusivamente a loopback para servicios propios; no abre una API Docker de red.

Corrección del inventario anterior: una consulta filtrada de imágenes no detectó Storage. El listado completo sí contiene imágenes existentes de Storage API v1.74.0 y v1.60.4, PostgreSQL 18 y el worker. Se usa v1.74.0, sin pulls/builds ni descarga de modelos. El compose oficial consultado actualmente referencia una versión posterior; la certificación local deberá indicar la versión realmente ejecutada.

Laboratorio único y aislado: PostgreSQL, Storage API con backend de archivos real, red propia y tmpfs acotados; worker existente se incorpora después. No se inicia otra instancia completa del ERP. La base es nueva, solo sintética; ninguna credencial o dirección operativa se incorpora a Git. Labels de propietario, finalidad, SHA y caducidad; logs rotados; registro privado de recursos dentro de .git. Cleanup valida propiedad y ausencia.

Presupuesto: hasta 4 GiB de almacenamiento adicional, menos de 1.5 GiB de tmpfs y aproximadamente 2.25 GiB de memoria agregada. Libre inicial Windows: C 410,783,473,664 bytes; D 350,502,907,904. Health de Storage: HTTP 200; creación real de bucket mediante el SDK: correcta. No se interpreta health como certificación funcional completa.

## C08: inspección de cliente real

La conexión real Runly Aero responde a whoami y descubrimiento de empresas. Tiene files:read y files:write, además de scopes de módulos. No se consultaron archivos privados ni se escribió en empresas operativas. Los identificadores, URL y detalles de la cuenta quedan fuera del repositorio.

El catálogo de herramientas disponible en esta conversación tiene los 67 nombres previos; faltan las cuatro herramientas nuevas. El paquete privado V6, versión 1.0.0, es App-backed: contiene solo la referencia de App y su presentación. No contiene MCP server, allowlist ni schemas editables dentro del paquete. Cambiar su descripción no publicaría las herramientas nuevas. La configuración administrada de la App debe refrescarse contra el servidor piloto actualizado; no se ha hecho esa modificación.

El propietario indicó un piloto HTTPS existente. Health y metadata OAuth responden HTTP 200; MCP sin token responde 401. La conexión actual y el piloto son recursos distintos: no se transfieren tokens entre ellos. Pendientes autenticación propia del piloto, elección de empresa sintética, revisión de los cambios y autorización cuando corresponda. Este resultado no certifica transferencia de archivos ni las operaciones nuevas desde ChatGPT.

## Gates en curso

C02: clasificar privacidad y cada advisory con rutas instaladas, corregir exposición y coordinar cambios compartidos. C03–C05: Storage/cola/worker/aceptación reales, sin publicaciones OCR sembradas. C06–C07: perfil SQL, respuestas compactas y continuación segura. C09–C10: cliente independiente, Claude y regresión funcional completa. C11: piloto reproducible y reversión, sin publicar. C12: plan de adaptadores y gate A05, sin implementación masiva.

Dictamen inicial: baseline APTO CON LIMITACIONES; Storage, OCR conjunto, seguridad, regresión, clientes, piloto y producción NO CERTIFICADOS mientras no exista evidencia correspondiente.

## C02-A: privacidad

Se revisaron las 27 coincidencias y sus líneas fuente: son direcciones sintéticas de fixtures de seguridad/dispositivos y un placeholder, no evidencia de 27 servidores reales. No se aceptaron por ser preexistentes. Se retiraron siete literales innecesarios: seis se sustituyeron por RFC 5737 en pruebas que solo validan campos/redacción/clasificación; el placeholder usa texto descriptivo. La prueba de redacción conserva la comprobación del nuevo valor.

Las otras veinte coincidencias ejercitan clases de red: aceptación RFC 1918, rechazo público/link-local, mezcla DNS y denegación antes del envío. Sustituirlas por RFC 5737 rompería esa cobertura. Diez líneas exactas de cinco archivos quedaron registradas por archivo y SHA-256 en `scripts/privacy-security-fixtures.json`, con motivo de revisión. La excepción solo afecta IPv4 de esas líneas inmutables; no permite otro archivo, otra línea, una dirección añadida, secretos ni direcciones nuevas dentro del mismo archivo.

| Componente | Hallazgos iniciales | Tratamiento |
| --- | ---: | --- |
| Verificación de plantillas API | 1 | Dirección documental en payload rechazado |
| Laboratorios Device Hub/labels | 4 | Aserciones adversariales exactas registradas |
| Evidencia de dispositivos | 2 | Dirección documental y aserción de redacción actualizada |
| Política de red device_registry | 12 | Aserciones exactas de clases de red registradas |
| Drawer/upgrade fixtures | 4 | Configuración LAN sintética exacta registrada |
| Clasificación de impresora | 1 | Dirección documental, sin cambio de regla |
| Placeholder de UI | 1 | Descripción en español |
| Importación de plantillas local-identity | 2 | Direcciones documentales en campos prohibidos |

Pruebas: 19/19 del escáner y plantillas; incluyen rechazo de editar o ampliar una línea revisada y conservación de los gates de credenciales/dominios. `pnpm check:privacy`: 9,623 archivos, cero hallazgos. No se repitieron laboratorios de dispositivos por estos cambios de fixtures/placeholder. El control de secretos completo y las dependencias tienen dictámenes separados; pasar este escáner no certifica toda la seguridad.

## C03�C06: aceptaci�n real y primeras correcciones

`RUNLY_MCP_M05C_ACCEPTANCE.json` registra el flujo PostgreSQL ? Supabase Storage API 1.74.0 ? cola API ? worker existente ? MCP HTTP SDK. Los originales se subieron por Files, se descargaron de Storage y se comprob� SHA-256; el acceso an�nimo al bucket privado fue rechazado. Las publicaciones OCR proceden del worker, nunca de fixtures insertados. La aceptaci�n reanud� trabajos pendientes despu�s de un primer l�mite temporal; el tiempo de espera de esa reanudaci�n no representa el tiempo total del corpus.

Resultado: 165 filas PDF/CSV concordantes (160 de 55 y cinco de 75), 300 im�genes enumeradas, 285 procesadas, cinco fallidas, cinco no compatibles y cinco pendientes. Las lecturas repetidas no aumentaron los intentos de OCR; revocar la membres�a impidi� leer el resultado retenido. La evidencia contin�a declarando PROCESSING_INCOMPLETE. Frente al texto dibujado: 169 aciertos y cinco falsos positivos literales; precisi�n 97.13%, cobertura de claves literales procesables 149/150. Una coincidencia OCR acredita texto extra�do, no validaci�n f�sica del equipo.

Correcciones: checksum en cargas ordinarias; conservar el parser estructurado al analizar CSV/XLSX/JSON/XML aunque ya exista �ndice textual; revalidar permisos actuales al entregar resultados sin recorrer dos veces el mismo grafo inmutable. Vistas summary/differences/evidence/full evitan entregar filas completas cuando no se requieren. Palabras comunes ajenas a la consulta ya no producen MATCH_LIMIT espurio. Cinco pruebas dirigidas de matching/transporte pasan, incluyendo revocaci�n y proyecci�n compacta.

El reporte completo midi� 508 consultas SQL para ocho llamadas MCP; todav�a no demuestra la reducci�n objetivo de 70% frente al baseline de 890 consultas para diez llamadas. No se declara aprobado ese gate. El backend file de Storage necesit� atributos extendidos: se reemplaz� su tmpfs por un volumen ext4 temporal, etiquetado y exclusivo. No se construyeron im�genes ni se descargaron modelos.

## C02-B: b�squeda legacy y aislamiento

La b�squeda aplica la pol�tica Files existente y los filtros de carpeta/tipo/m�dulo/workspace/record antes del ranking y del l�mite. El aviso de pendientes solo considera archivos actuales de ese mismo conjunto autorizado. El cursor cifrado incorpora todos esos filtros y el l�mite. Se conserva la comprobaci�n actual de acceso antes de entregar texto. El conjunto autorizado tiene un l�mite expl�cito de 50,000 IDs: se rechaza con 422 y se solicita acotar, sin declarar agotado el corpus.

Una prueba dirigida con PostgreSQL real y 122 archivos privados alternados recuper� las 61 filas autorizadas en p�ginas de 50+11, sin duplicados; un trabajo pendiente invisible no cambi� el aviso. Cambiar siete filtros invalid� el cursor. Son placeholders de metadatos para probar autorizaci�n, sin publicaciones OCR sembradas. El bootstrap usa el pre�mbulo real de migraci�n de atlas_unaccent, omitido por schema push. Las fixtures reducidas antiguas de Content Intelligence requieren incorporar sus tablas ACL antes de repetir su suite; este resultado no certifica esa regresi�n completa.
