# Runly MCP 2.0 — Auditoría inicial M00

Fecha: 2026-12-12. Base inspeccionada: `571ed9d5696d84de9e1c8076c9ff7558702a3bd3`, rama `main`. Alcance: código local, registro ejecutable, contratos y pruebas dirigidas. No se consultaron empresas, archivos ni infraestructura de una instalación operativa. El estado desplegado, las políticas activas y la compatibilidad de cuentas comerciales siguen sin verificar.

Entregables complementarios: [inventario completo](RUNLY_MCP_2_0_INVENTORY.md) y [arquitectura, contratos, fases y aceptación](RUNLY_MCP_2_0_ARCHITECTURE.md). Estos tres documentos cubren los 14 entregables iniciales. No implementan MCP 2.0 ni cambian contratos de producción.

| Entregable solicitado | Ubicación |
| --- | --- |
| 1–4: auditoría, inventario, cobertura y brechas | Este documento y el inventario enlazado |
| 5–6: arquitectura y contratos preliminares | Arquitectura: decisión, superficie MCP y contratos comunes |
| 7–8: reutilización de Content Intelligence e integración RME3 | Arquitectura: componentes y sección RME3; evidencia actual en esta auditoría |
| 9–10: operaciones masivas, autorización y confirmaciones | Arquitectura: conciliación, escrituras y seguridad |
| 11–13: fases, dependencias/riesgos y criterios de aceptación | Arquitectura: plan, pruebas y decisiones pendientes |
| 14: infraestructura y tokens | Arquitectura: medición de schemas y presupuestos propuestos |

## Método y nivel de evidencia

Se consultó primero el grafo `D-RacoonDevs-runly`; las consultas por ruta localizaron MCP y sus símbolos. El grafo no devolvió funciones de Content Intelligence; se recurrió a búsqueda y lectura directa para completar esa zona y corroborar los archivos actuales. No se reindexó el monorepo ni se arrancó infraestructura.

Se instanció `createCapabilityRegistry({ prisma: {} })` sin consultar una base. Resultado: **67 herramientas, 21 adaptadores, 112 definiciones de consulta y 81 de acción**, más las herramientas especializadas de Inventario, descubrimiento e importación. Hay **31 tipos de destino** para originales. Estos números son superficie declarada, no pruebas de que todas las operaciones funcionen con datos reales.

Estados usados: **actual** = ruta registrada y comportamiento inspeccionado; **parcial** = existe una parte pero no satisface el objetivo universal; **ausente** = no se encontró contrato registrado para esa capacidad en el árbol inspeccionado; **propuesto** = diseño por implementar. Una pantalla, un import o un proveedor no se cuentan como herramienta ejecutable.

## Arquitectura actual y fronteras

1. [index.js](../../apps/api/src/index.js) monta `createMcpRouter` e inyecta `routeLoader.invokeModule`.
2. [router.js](../../apps/api/src/mcp/router.js) expone `/mcp`, metadata OAuth, registro, autorización, consentimiento, tokens, revocación, cuenta, actividad y aprobación de propuestas. Configuración opt-in, HTTPS salvo loopback, validación Host/Origin, `no-store`, cuerpos de 64 KiB y cuotas distribuidas.
3. [server.js](../../apps/api/src/mcp/server.js) usa SDK MCP y Streamable HTTP, servidor identificado como `runly-erp` versión `1.1.0`. Registra herramientas, esquemas Zod, anotaciones y resultados estructurados. Filtra herramientas de dominio por scope; las herramientas legadas se anuncian por otra vía, con autorización al ejecutarse. No hay un servidor distinto por módulo.
4. [registry.js](../../apps/api/src/mcp/registry.js) mantiene una lista explícita de adaptadores nativos. Los contratos de consultas/acciones se convierten en uniones tipadas por operación dentro de herramientas `query/prepare/commit`.
5. [capability-facade.js](../../apps/api/src/mcp/capability-facade.js) descubre módulos, filtra permisos/scopes y despacha Inventario, importaciones y runtime de dominio. Parte de las capacidades reutiliza servicios deterministas compartidos con MirAI, sin invocar un modelo.
6. [access.js](../../apps/api/src/mcp/access.js) resuelve identidad activa, membresías, roles, permisos individuales y módulos habilitados. El contexto pertenece a una empresa consentida; no depende de la última empresa abierta en el ERP.
7. [domain-runtime.js](../../apps/api/src/mcp/domain-runtime.js) persiste propuestas versión 2 en `mcp_state`: fingerprint, vista previa, decisión web, caducidad, revisión y recibo. Inventario tiene su flujo legado; archivos usan versión 3. No conviene reemplazarlos de una vez.

El Developer Hub tiene otra finalidad (construir/distribuir módulos); esta auditoría se centra en el MCP operativo montado por el ERP. No se usaron herramientas conectadas a una empresa para inferir lo que permite este checkout.

## Matriz de cobertura por módulo

Todas las filas con adaptador son **parciales respecto al objetivo 2.0**. El [inventario](RUNLY_MCP_2_0_INVENTORY.md) enumera nombres y permisos exactos; esta matriz describe alcance y brecha. Las asociaciones nativas y referencias privadas no son intercambiables.

| Módulo / fuente inspeccionada | Lectura MCP actual | Escritura MCP actual | Brecha hacia el objetivo |
| --- | --- | --- | --- |
| [Inventario](../../apps/api/src/mcp/adapters/inventory.js) | Buscar, detalle, catálogos, resumen; detalle incluye valores personalizados; scope de áreas | Plan de alta de hasta 20 acciones, catálogos incluidos; edición de un activo; adjuntos por Files | Conciliación por cientos de series, historial/evidencia integral, actualización masiva y cobertura exacta |
| [Compras](../../apps/api/src/mcp/adapters/purchases.js) | Pendientes, documentos, aprobaciones y gasto | Solicitud; decisión de aprobación; importación de hasta 50 órdenes/facturas con relaciones | Extraer archivos automáticamente, conciliar partidas/recepciones, búsqueda documental profunda; nunca saltarse workflow |
| [Flota](../../apps/api/src/mcp/adapters/fleet.js) | Vehículos, conductores, resumen, documentos y reportes paginados | Vehículo y póliza: crear/actualizar; adjuntos a destinos existentes | Preparar reporte de daños desde fotos, validar VIN/placas en lote, historial y documentos cruzados |
| [Archivos](../../apps/api/src/mcp/adapters/readonly.js) | Metadatos, búsqueda de metadatos, destinos y adjuntos de registro | Importar originales y asociar a destino con aprobación | Árbol/ruta/carpeta exacta, recursión, contenido/OCR/estados, versiones y propiedades como contrato MCP |
| [Documentos](../../apps/api/src/mcp/adapters/documents.js) | Metadatos, tipos y plantillas | Generar desde plantilla; originales vía Files | Extraer/conciliar documentos y referencias por unidad; no confundir generar con editar documento existente |
| [Contactos](../../apps/api/src/mcp/adapters/contacts.js) | Búsqueda, detalle, resumen | Crear/actualizar; adjuntos | Importación/conciliación masiva, detección de duplicados y campos completos según esquema |
| [RH](../../apps/api/src/mcp/adapters/hr.js) | Empleados, detalle, catálogos, elegibles, resumen | Crear/actualizar empleado | Operaciones masivas, evidencia y controles por campo; no implica nómina o altas de usuarios |
| [Asistencia](../../apps/api/src/mcp/adapters/attendance.js) | Presencia, estado, cuotas, horas y extras | Sin acciones de dominio registradas | Mantener lectura; acciones nuevas requieren reglas propias de asistencia |
| [Proyectos y tareas](../../apps/api/src/mcp/adapters/projects.js) | Listas, detalles, carga y tiempo | Proyectos/tareas crear/editar; registrar tiempo | Conciliación, cobertura paginada uniforme; membresías y permisos de proyecto siguen vigentes |
| [Calendario](../../apps/api/src/mcp/adapters/calendar.js) | Eventos, resumen, huecos y calendarios | Crear/editar y agregar participantes | Importación masiva, conflictos, efectos de invitaciones; listado acotado no es exportación |
| [Notas](../../apps/api/src/mcp/adapters/notes.js) | Buscar/leer, carpetas, etiquetas, páginas | Crear, renombrar/mover, agregar contenido | No reconstruir bytes colaborativos; ampliar búsqueda/evidencia usando servicio Yjs existente |
| [Canvas](../../apps/api/src/mcp/adapters/canvas.js) | Boards, tipos, resumen y hotspots | Crear board y editar hotspot | Relaciones/evidencias masivas; no equivale a edición libre de todos los objetos |
| [Chat/transcripciones](../../apps/api/src/mcp/adapters/chat-transcripts.js) | Conversaciones propias, grabaciones, transcripciones, lectura por tramo, búsqueda y documentos generados | Sin envío ni cambios de mensajes | Importar/transcribir audio externo no está cubierto; lectura de transcripciones sí existe |
| [PFM](../../apps/api/src/mcp/adapters/pfm.js) | Carteras, movimientos, categorías, presupuestos, resúmenes | Movimientos y presupuestos crear/editar | Conciliación universal y adjuntos como evidencia; referencias privadas no modifican saldos |
| [Ledger](../../apps/api/src/mcp/adapters/ledger.js) | Cuentas, transacciones, categorías, grupos y resumen | Crear/editar transacción | No transferencias bancarias genéricas; exactitud monetaria y lotes con reglas contables |
| [Website](../../apps/api/src/mcp/adapters/website.js) | Releases, páginas, bloques, media y estado | Configurar sitio, borradores, publicar, revertir y despublicar | Publicación ya existe y es sensible; no habilitar checkout/pagos por este permiso |
| [Catálogo](../../apps/api/src/mcp/adapters/catalog.js) | Productos, detalle, categorías | Crear/editar producto y crear categoría | No equiparar stock comercial con activos de Inventario; publicación exige confirmación sensible |
| [LMS](../../apps/api/src/mcp/adapters/lms.js) | Cursos, lecciones, preguntas, matrículas, plantillas y evaluaciones | Cursos, secciones, lecciones, preguntas, plantillas y acciones de evaluación | Contratos amplios ya existentes; cada acción conserva validaciones y condiciones propias |
| [Studio](../../apps/api/src/mcp/adapters/studio.js) | Diseños, plantillas, media, iconos, guía y revisión | Crear/editar/aplicar cambios, guardar/editar/publicar plantilla | Preservar revisiones y permisos; no implica ejecutar código arbitrario |
| [Identidad y actividad](../../apps/api/src/mcp/adapters/readonly.js) | Candidatos activos y actividad propia | Sin administración de roles/cuentas | Exposición mínima; evitar convertir descubrimiento en administración universal |
| [Core/RME3 acciones](../../apps/api/src/mcp/adapters/module-actions.js) | Acciones declarativas y registros elegibles | Ejecutar acción `business` hasta 100 registros, con confirmación sensible | Ya ejecutable para acciones compatibles; faltan consultas genéricas tipadas y cobertura de entidades |
| RME3 `mcp.version=1` | Entidades y campos autorizados, `discoveryOnly` | Sin CRUD genérico por esa metadata | Evolucionar opt-in; nunca SQL o handler libre |
| Automatizaciones | Adaptador existe, pero no está incluido en `factories` | No se anuncia en este registro | Importar un archivo no activa su capacidad; decidir inclusión y scopes como fase independiente |
| POS, Growth, notificaciones, administración de instancia y módulos futuros | Sin adaptador MCP operativo aquí | Sin herramientas equivalentes en este registro | Incorporación explícita y progresiva; sus APIs/pantallas no prueban cobertura MCP |

## Archivos: diferencia entre almacenar, reconocer y operar

[Files](../../apps/api/src/services/files-service.js) admite más MIME que el importador MCP. Almacenar un `.xls` o ZIP no significa extraerlo. [Importación MCP](../../apps/api/src/mcp/file-import.js) conserva originales, MIME detectado y SHA-256; máximo cinco archivos, 10 MiB por archivo y 30 MiB por propuesta. `prepare` descarga y verifica sin guardar en Storage; `commit` vuelve a obtener referencias y verifica bytes. Eso no es un analizador temporal disponible para el asistente.

| Formato | Importar original MCP | Extraer en Content Intelligence permanente | Análisis temporal existente / brecha |
| --- | --- | --- | --- |
| PDF digital/escaneado | Actual | Texto digital; OCR de páginas sin texto según política; parcial por límites | Home admite PDF; no expuesto por MCP |
| JPEG/PNG/WebP | Actual; GIF también se almacena | OCR, palabras/coordenadas/confianza según motor | Home admite imágenes; falta puente MCP |
| HEIC/HEIF/AVIF/TIFF | Sin soporte dedicado del importador MCP | Servicio media y OCR existentes, sujetos a decoder/política | Temporal detecta estos formatos; confirmar imagen instalada antes de prometer soporte |
| DOCX/PPTX/XLSX | OOXML sin macros/ActiveX | Cuerpo/encabezados/pies; diapositivas; hojas/celdas | Temporal actual solo imagen/PDF; ampliar reutilizando extractor |
| XLS legado | Ausente como formato binario de importación | No hay rama de extracción XLS en worker inspeccionado | Nuevo lector/conversor aislado, si se justifica dependencia |
| CSV/TSV/TXT/Markdown | TXT/CSV UTF-8; otros textos pueden quedar como `text/plain` | Lectura UTF-8 como documento, no tabla tipada CSV | Falta parser por filas, detección explícita de codificación y esquema |
| JSON/XML/CFDI | XML seguro dedicado; JSON puede entrar como texto, sin contrato JSON estructurado | Texto; XML sin DTD/entidades, no validación fiscal universal | Reutilizar servicios fiscales donde existan; conservar importes/UUID originales |
| ZIP genérico | Ausente; OOXML es un caso específico | Worker reconoce contenedor Office, no archivo ZIP universal | Nuevo desempaquetado controlado; no habilitar RAR/7z por accidente |
| Audio/video | No importación universal MCP | No rama de transcripción en content-worker | Hay transcriber de llamadas y lectura MCP de transcripciones; no equivale a audio arbitrario |

Fuentes primarias: [worker.py](../../apps/content-worker/worker.py), [media.py](../../apps/content-worker/media.py), [temp-jobs.js](../../apps/api/src/services/content-intelligence/temp-jobs.js), [router Content Intelligence](../../apps/api/src/routes/content-intelligence.js).

XLSX lee valores almacenados, nunca evalúa fórmulas; su representación `A1: valor` conserva referencia de celda pero no ofrece tabla de importación tipada. Un número Excel con formato visual `00000` puede tener valor almacenado `123`: no certificar preservación de `00123` sin interpretar el formato o pedir revisión. CSV no UTF-8 falla en las vías actuales; no atribuir soporte multiencoding.

## Carpetas, versiones, OCR y entidades

[folders.js](../../apps/api/src/services/files/folders.js) ya implementa carpetas PRIVATE/COMPANY, árbol visible, miembros, jerarquía, descendientes para operaciones internas y grupos virtuales por módulo/registro. Las [rutas](../../apps/api/src/routes/files-folders.js) y la UI usan estos servicios; `files_search` MCP solo recibe texto y página. No ofrece `folderId`, ruta ni recursión. La futura resolución de ruta debe usar el árbol visible, manejar raíces virtuales y ambigüedades, y no enumerar padres ocultos.

Content Intelligence ya mantiene jobs, revisión de contenido, páginas digitales/OCR, texto, códigos, confianza y geometría. `result` distingue desactivado, no procesado, no compatible y los estados persistidos; informa unidades completadas, errores, publicación previa y palabras omitidas. Hay procesos de solicitar/reprocesar/cancelar, backfill, recuperación HEIC y PDF buscable. Son rutas web/API; no aparecen en `runly_files_query`.

La búsqueda de contenido admite carpeta **exacta**, MIME, workspace, módulo y otros filtros del servicio. No se encontró expansión recursiva de `folderId` en esa consulta. Usa FTS, trigramas, prefijos/frases y variantes OCR controladas. Estas variantes no son evidencia exacta. El normalizador de búsqueda no sustituye una comparación literal de identificadores.

[record-links.js](../../apps/api/src/services/content-intelligence/record-links.js) extrae candidatos de identificadores y códigos, sugiere registros y permite vínculos. Es una heurística acotada (hasta seis identificadores y doce sugerencias), no un motor universal de entidades verificadas. La lectura de vínculos filtra permisos de proveedor; revisar ACL por registro antes de reutilizar títulos persistidos como evidencia.

Files usa `contentRevision`, checksum y recuperación Office; no se encontró herramienta MCP para enumerar versiones. La revisión actual del índice no equivale a historial navegable de versiones. El acceso/versionado Office debe inspeccionarse específicamente antes de cerrar el contrato de versiones; no se certifica una API universal por la existencia de `contentRevision`.

## Búsqueda transversal: qué reutilizar y qué falta

[run-search.js](../../apps/api/src/services/search/run-search.js) coordina proveedores nativos y personalizados, con límites de 5 por defecto / 10 máximo por proveedor y timeout de 2.5 s. Los fallos se omiten de grupos: respuesta útil para navegación, insuficiente para afirmar cobertura completa. [custom-module-providers.js](../../apps/api/src/services/search/custom-module-providers.js) usa hasta cuatro columnas de texto, excluye nombres de secretos, filtra empresa y soft delete; no prueba ACL por registro/campo de cualquier módulo personalizado.

[mirai-federated-search.js](../../apps/api/src/routes/chat/mirai-federated-search.js) ya combina proveedores y Content Intelligence, prioriza identificadores y entrega hasta ocho registros y cinco archivos. No está registrado como herramienta MCP. Su límite y manejo de fallos impiden usarlo directamente para conciliar 165 series. Reutilizar las piezas, añadiendo cobertura, ACL y ejecución determinista.

No se encontró contrato MCP universal de reconciliación persistente, snapshot de fuentes, comparación compuesta, resultados por fila o cancelación. Sí hay lotes especializados: altas de Inventario, documentos de Compras y acciones RME3. No es necesario construir otro motor OCR o índice vectorial para el primer caso.

## Autorización, aprobación y garantías actuales

OAuth y [access.js](../../apps/api/src/mcp/access.js) comprueban grant, identidad, empresas, membresías, roles, permisos y módulos. Las ACL de registros dependen del servicio/adaptador: Archivos verifica propietario, comparticiones y contexto; Inventario aplica áreas; otros dominios tienen sus reglas particulares. Esta inspección no certifica permisos por campo uniformes.

El runtime de dominio exige lectura para revisar cambios, aprobación web explícita, confirmación sensible cuando procede y re-preparación con fingerprint. Propuestas duran 600 s. `commit` bloquea grant/propuesta, toma lock por módulo/empresa, usa Serializable, reintenta solo abortos de serialización hasta dos veces adicionales y guarda auditoría/recibo. La transacción tiene timeout de 30 s. No extrapolarlo a 1,000 registros.

Importaciones revalidan destino, scopes, revisión y hashes; metadata/asociaciones/recibo se confirman en DB y objetos nuevos se compensan si falla. DB y Storage no comparten transacción distribuida. Un corte abrupto o fallo de limpieza puede dejar un objeto huérfano; el código no garantiza eliminación inmediata. Hay destinos públicos deliberados para Website/Catálogo, que deben seguir mostrándose como tales en la aprobación.

RME3 invoca su ruta propia desde `module_action_run`. Esa invocación no recibe explícitamente el cliente transaccional del runtime; **no se ha demostrado atomicidad conjunta** entre acción de módulo, efectos y recibo MCP. Se necesita prueba de corte/reintento y contrato de idempotencia de extremo a extremo antes de ampliar lotes.

## Brechas y riesgos priorizados

Los hallazgos estáticos no se presentan como exploits reproducidos. P0 bloquea afirmar seguridad/exhaustividad; P1 bloquea el flujo de aceptación; P2 mejora cobertura o eficiencia.

| ID | Prioridad / evidencia | Hallazgo e implicación | Acción y prueba requerida |
| --- | --- | --- | --- |
| A01 | P0; código `service.search` | Se limita candidatos antes de ACL y solo se emite cursor si `data.length === pageSize`; una página mixta puede ocultar coincidencias accesibles posteriores. El comentario del servicio reconoce incompletitud | Filtrar ACL en ranking o continuar barrido acotado con cobertura explícita. Integración con >50 candidatos y permisos mixtos |
| A02 | P0; código `service.search` | `pendingProcessing` consulta existencia de jobs de toda la empresa, sin ACL de archivo. Puede revelar actividad de archivos invisibles, aunque no sus nombres | Señal solo del conjunto autorizado o estado genérico de cobertura; prueba de dos usuarios con jobs privados |
| A03 | P1; código de cursor | Scope del cursor incluye empresa/perfil/texto/searchIn, pero no todos los filtros (carpeta, MIME, workspace). Clave aleatoria por instancia de servicio; restart invalida cursores | Vincular filtros completos y versión de política; snapshot para jobs duraderos; probar cambio de filtros y reinicio |
| A04 | P0; frontera de proveedores | Filtro de permiso de módulo no demuestra autorización por registro/campo. Proveedor RME3 consulta tablas con scope empresa; vínculos guardan títulos | Validar ACL del dominio para resultados, fragmentos y agregados, sin ampliar scopes. Pruebas adversariales por registro |
| A05 | P0; frontera RME3 | Atomicidad acción/recibo no demostrada al invocar ruta fuera del cliente de transacción explícito | Inbox/outbox o idempotencia durable del dominio; crash después del efecto y antes del recibo |
| A06 | P1; importador y worker | Validación Office del importador abre ZIP y lee tipos sin el presupuesto expandido explícito que sí aplica el worker | Preflight central directory/ratio/entradas antes de descomprimir; bomb fixture con límite de memoria/tiempo |
| A07 | P1; registro inspeccionado | MCP Files carece de árbol, ruta, OCR, estado y procesamiento, aunque API ya tiene piezas | Adaptadores finos autorizados sobre servicios existentes; contratos de cobertura y evidencia |
| A08 | P1; parser/normalizador | Búsqueda normalizada y valores numéricos XLSX no son comparación literal; no hay parser universal por fila | Preservar `rawValue`, valor comparado y regla explícita; casos `00123`, guiones, O/0 y precisión monetaria |
| A09 | P1; límites | 20 acciones Inventario, cinco originales, 50 documentos, 100 registros RME3, cuerpo 64 KiB | Jobs con entradas por referencia, lotes controlados y resultados paginados; no subir límites sin medición |
| A10 | P1; cliente externo | Esquema de archivos compatible no demuestra entrega real de adjuntos desde una cuenta | Ensayo real por cliente, versión y cuenta; importación Runly como alternativa explícita |
| A11 | P2; docs vs registro | Guías hablan de 50/61 herramientas, 27/30 destinos y ciertas capacidades bloqueadas que hoy están registradas | Inventario M00 usa código actual; en M14 actualizar guías y sus fuentes generadoras, sin copiar afirmaciones históricas |

No se detectó una herramienta pública de SQL libre o ejecución arbitraria en el registro. Esto no sustituye pentest, revisión de dependencias ni validación adversarial de rutas RME3.

## Compatibilidad externa verificada documentalmente

Consulta de documentación primaria: 2026-12-12. No hubo conexión manual a cuentas ChatGPT/Claude ni prueba de red contra una instancia.

| Cliente | Base comprobada | Límite / validación pendiente |
| --- | --- | --- |
| ChatGPT | El importador declara `openai/fileParams`, campo superior `files`, cuatro propiedades de referencia y dos requeridas, conforme a la [referencia de OpenAI](https://developers.openai.com/plugins/reference#file-apis) | URLs temporales y entrega efectiva dependen del cliente; probar prepare/aprobación/commit con originales reales |
| Claude remoto personalizado | La [ayuda oficial](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) indica conexión desde nube y ausencia de file transfers para conectores personalizados | No prometer acceso a adjuntos locales; usar archivos ya en Runly o carga autorizada en Runly |
| Otros clientes MCP / SDK | [Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) son contenido identificado por URI; [OAuth](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) define autorización HTTP | Una URI no garantiza transporte de archivos del chat al servidor. Negociar capacidades y ensayar versión fijada |

Las pruebas históricas del repositorio describen Inspector/SDK; no se reejecutaron aquí. La versión MCP de transporte se negocia con el SDK y debe registrarse en la futura matriz de ensayo; no se deduce de la versión comercial “2.0”.

## Verificación ejecutada y cierre M00

Se ejecutó un único grupo dirigido, sin DB ni Docker:

```text
node --test apps/api/src/mcp/__tests__/domain-contracts.test.js apps/api/src/mcp/__tests__/module-actions.test.js apps/api/src/mcp/__tests__/file-import.test.js apps/api/src/services/content-intelligence/search-query.test.js apps/api/src/services/content-intelligence/page-schema.test.js
19 pruebas aprobadas; 0 fallos; 0 omitidas.
```

Comprueba construcción/esquemas del registro, sensibilidad, fingerprint, delegación de acciones, validación de archivos/downloader, variantes de identificadores y geometría. Usa dobles en fronteras: **no certifica integración PostgreSQL/Storage/OCR ni los 67 tools de extremo a extremo**. Esas verificaciones quedan expresamente en los gates del plan. No se ejecutó `pnpm test:mcp`: su runner inicia PostgreSQL Docker; no es necesario para esta entrega documental.

La generación del inventario se hizo desde las definiciones actuales, sin alterar el catálogo generado existente. Se verificaron 51 enlaces relativos, todos válidos, y bloques Markdown equilibrados. `pnpm check:privacy` revisó 9,567 archivos y falló con 27 hallazgos `non-example-ipv4` en archivos fuera de esta tarea (scripts/pruebas de Device Hub, tickets y runtime local); no se corrigieron ni incluyeron cambios ajenos. El fallo global no se declara aprobado. No se incorporan rutas empresariales reales ni documentos del caso original.

El mismo inspector de privacidad (`inspectFile`, exportado por `scripts/check-repository-privacy.mjs`) se ejecutó directamente sobre los tres documentos nuevos: **0 hallazgos**. Esta comprobación acotada no reemplaza el gate global fallido.

Servicios iniciados: ninguno. Imágenes, volúmenes, contenedores, migraciones o instalaciones: ninguno. No se usó infraestructura existente ni se crearon laboratorios. Recursos conservados: estos tres documentos finales; registro ligero de sesión en `.git`, marcado cerrado al terminar. No hay temporales grandes ni operaciones pesadas que requieran medir presupuesto de disco. Los cambios de otras sesiones quedaron fuera del alcance y del commit.
