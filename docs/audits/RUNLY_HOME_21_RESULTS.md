# Runly Home 2.1 - candidato de liberacion local (Q1 a Q5)

Fecha: 2026-12-03 (cierre: 2026-12-04). Estado: candidato de liberacion **local listo para autorizar su publicacion**. Todo esta en commits locales sobre `main`: sin push, sin despliegue, sin migraciones, sin paquetes ni imagenes publicadas. Base: `docs/audits/RUNLY_HOME_21_Q0_AUDIT.md` (`4def96536`). MirAI 2.0 queda fuera.

**Publicado el 2026-12-04** como `95fd6c604` (paquetes `0.1.0-source.95fd6c604...`, Hub `17c835b`/`b52a4f2`, runly-web `c860169`); SHA, CI, imagenes, compatibilidad, actualizacion y rollback en `docs/releases/RUNLY_HOME_21_RELEASE_2026-12-04.md`. Los SHA de esta tabla son los locales originales.

El resultado del cierre (validaciones pendientes, compatibilidad entre repositorios y procedimiento de publicacion) esta en las secciones 13 a 18.

| Bloque | Commit | Contenido |
| --- | --- | --- |
| Q1 | `58218a882` | contrato de plan, gramatica analitica, `POST /home/query` y exportaciones (Inventario) |
| Q2 | `763541752` | superficie de resultados en el Home, continuacion, graficas, exportacion e informe PDF |
| Q3 | `4cecbfe86` | adjuntos en el compositor, lectura deterministica y comparacion de numeros de serie |
| Q3.1 | `302a1fdf8` | ceros a la izquierda de Excel, eleccion de fila de encabezados, texto reconocido desde Archivos, cambio de empresa por estado sellado |
| Q4 | `5fb26faa9` | fuentes declarativas: Flota, Compras, Tareas, Calendario y Archivos; Inventario pasa a ser una fuente mas |
| Q4 (RME3) | `4d963ded7` | `manifest.homeQueries`: los modulos del Constructor responden consultas sin codigo |
| Q5 | `41c1fdb9f` | fuentes listas antes del Enter, graficas neutrales, movimiento reducido, guardia de cero IA |
| Cierre | `13e48c724` | `homeQueries` nunca expone campos con nombre de credencial (misma regla que la busqueda global) |

## 1. Arquitectura

```
Compositor del Home (texto)
  -> GET /home/query/sources (solo las fuentes que la persona puede consultar; al montar el compositor)
  -> grammar.js (local, sin red; palabras de cada fuente + reglas comunes)
  -> plan runly.query/v1
  -> POST /home/query
       requireActiveCompany
       catalogo de fuentes (base + Constructor, se rehace si cambian los modulos)
       registro de capacidades de MirAI: una herramienta home.<modulo>.<entidad> por fuente
         (modulo instalado, habilitado para la empresa, permiso de lectura)
       validacion contra la declaracion de la fuente (Zod estricto)
       resolucion de terminos contra catalogos visibles
       ejecutor compartido (Prisma) | memoria acotada (Calendario) | propio (Inventario, Constructor)
  -> HomeQueryWorkspace (lazy): numero, tabla, grafica, lista, chips, acciones
```

Una **fuente** es una declaracion, no codigo de pantalla: modulo, entidad, permiso, etiquetas, palabras y reglas, filtros cerrados (valores, catalogos, banderas), dimensiones, medidas, periodo y columnas de lista. El navegador construye la gramatica con lo que devuelve `GET /home/query/sources`; no hay codigo por modulo en el cliente. Inventario se envolvio como una fuente mas (`sources/inventory.js`) que conserva su analitica, su alcance por areas y sus terminos.

Ningun paso llama a un modelo. El Home tiene cuatro estados: Inicio, busqueda, consulta o archivos (`work`) y conversacion de MirAI. MirAI solo se abre cuando la persona pulsa «Preguntar a MirAI».

### Archivos

- Servidor: `apps/api/src/services/home-query/` (`plan.js`, `index.js`, `exports.js`, `sources/{index,executor,inventory,fleet,purchases,work,builder}.js`), `routes/home-query-routes.js`.
- Contrato RME3: `packages/module-engine/src/manifest-home-queries.js`; toolchain: `packages/module-compiler/src/{definition,features}.js` y `templates/manifest.js`.
- Cliente: `apps/desktop/src/lib/universal/query/{grammar,results,attachments}.js`, `lib/useCommandEngine.js`, `app/home/HomeQueryWorkspace.jsx`, `HomeResultChart.jsx`, `HomeAttachmentWorkspace.jsx`, `HomeRecognizedText.jsx`, `WorkspaceHome.jsx`.

### Herramientas reutilizadas

- Registro de capacidades de MirAI (`createMiraiCapabilityRegistry`, `createScopedErpContextResolver`) con herramientas sin `run()`: solo deciden disponibilidad.
- Visibilidad de cada modulo: alcance por areas de Inventario (`scopeFor`, `scopeSql`), proyectos visibles (`listProjects`), visibilidad de Archivos (`visibility.listWhere`, `folderVisibleWhere`), `eventService.listEvents` de Calendario.
- Patron de `home-widgets-routes.js` para leer tablas del Constructor (identificadores comprobados, valores enlazados).
- Exportacion de Inventario (`createInventoryExportService`), `pdfkit` con `drawPdfHeader/Footer` y `resolveCompanyBranding`, `csvCell`, ExcelJS con celdas de texto, recharts, `saveBlob`, `saveHtmlAsNote` de Notas.

## 2. Contratos

### Plan `runly.query/v1` (`plan.js`)

`{ v: 1, module, entity, op, field?, filters, period?, groupBy?, measure?, order?, page?, limit?, present?, terms? }`

- `op`: `count | list | group | duplicates` (cada fuente declara las suyas). `group` exige `groupBy`.
- `filters`: claves cortas con texto o booleano; la fuente define cuales existen y sus valores. Cualquier otra clave da 400.
- `period`: `today | tomorrow | week | next7 | month | last30 | year`, calculado en el servidor con la zona configurada. Los campos futuros (vencimientos, eventos, servicios) toman la semana, el mes o el ano completos.
- `measure`: una suma declarada (costo de servicios, horas programadas). El conteo siempre se devuelve.
- `terms`: hasta 6 palabras que el servidor resuelve contra catalogos visibles, o pregunta.
- Limites: `page` 1-1000, `limit` 1-50, 50 grupos con aviso de «mas grupos», 50 filas por pagina, 5000 filas al exportar registros.

Respuesta: `{ status: 'ok', plan, chips, result, source }` o `{ status: 'needs_input', plan, ambiguities, unmatched, source }`. Cada grupo trae `drill` calculado en el servidor (el navegador nunca deriva un filtro). `source` es la descripcion sin funciones: etiquetas, columnas, dimensiones, medidas, periodo.

### Declaracion de una fuente (servidor)

`{ module, entity, permission, label, icon, noun, countLabel, path, record, note, priority, ops, words, rules, filterWords, filters, dimensions, measures, quick, period, list, memory?, custom? }`

- `filters.<clave>`: `{ values }` (enumeracion), `{ catalog }` (id de un catalogo visible) o `{ flag, where(ctx) }`.
- `dimensions.<clave>`: `{ field, labels | catalog, empty, series?, merge? }`.
- `rules`: frases (`palabra palabra`, alternativas con `|`) que fijan filtros, dimension, medida o campo.

### `manifest.homeQueries` (RME3, `homeQueries: 1`)

```js
homeQueries: [{ key, model, permission, label, noun: [uno, varios], words, icon?,
  filters?: [campo], dimensions?: [campo], measures?: [campo], period?: campo, columns: [campo] }]
```

- Hasta 4 por modulo; `permission` debe estar en `permissions`; cualquier otra clave se rechaza al instalar (`validateHomeQueries`).
- Tipos admitidos: filtros `select | boolean`, dimensiones `select | boolean | text` mas «Mes», medidas `number | decimal`, periodo `date | datetime` (por omision la fecha de alta).
- En ejecucion cada campo se comprueba contra `RunlyField` y las columnas reales; si falta uno o cambio de tipo, la consulta no se ofrece. El SQL lo arma la API: `company_id = $1` primero, `enabled = true` si existe, valores siempre enlazados, identificadores solo de metadatos verificados.
- El catalogo se revisa cada 30 s como maximo y se rehace solo si cambian los modulos con `homeQueries` (instalar, actualizar, desactivar, desinstalar). Sin reinicio.
- Documentado en `docs/developers/servicios-y-eventos.md` y en el paquete de documentacion del ZIP.

### Adjuntos (Q3, sin cambios de contrato en Q3.1)

- `POST /home/attachments/inspect` -> `sheet` (ahora con `rows` completas, `width`, `headerRow`, `headerConfidence`, `lossy`), `document` o `image` (+ `contentIntelligence`).
- `POST /home/inventory/serials/compare` y `/export`: comparacion de solo lectura con el alcance por areas.

## 3. Matriz de capacidades

Estado: **verificado** (navegador o API real), **implementado** (pruebas unitarias o API, sin navegador), **parcial**, **no incluido**.

| Aplicacion | Consultas | Estado |
| --- | --- | --- |
| Inventario | total, lista, por marca/tipo/modelo/ubicacion/area/estado/estado administrativo, altas por mes, sin numero de serie, series y numeros de activo duplicados, terminos de catalogo con aclaracion | verificado |
| Flota - vehiculos | total, en mantenimiento/activo/inactivo, por estado, tipo, marca y ano, sin conductor, seguro por vencer (30 dias), terminos de catalogo | verificado (estado, mantenimiento, desglose, conteo independiente); tipo/marca devuelven «Sin tipo/Sin marca» en los datos de prueba |
| Flota - servicios | por tipo, vehiculo y estado, proximos servicios (30 dias), costo registrado (suma), por mes | verificado (costo del ano, costo por vehiculo, serie mensual) |
| Compras - ordenes | por estado y proveedor, pendientes, sin factura, por mes | verificado; modo documental: **sin importes** |
| Compras - facturas | por estado y proveedor, vencidas, sin orden | verificado por API |
| Tareas | mias, pendientes, terminadas, vencidas, urgentes, por proyecto, responsable, estado y prioridad, por vencimiento | verificado |
| Calendario | hoy, manana, semana, proximos 7 dias, por dia, semana y calendario, con invitados, todo el dia, **horas programadas** (no trabajadas) | verificado; periodo maximo 62 dias |
| Archivos | por tipo, carpeta y mes, mios, PDF/imagenes/hojas, solo metadatos | verificado |
| Modulos del Constructor | total, lista, agrupacion, filtros por opciones, sumas, por mes, exportacion de registros | verificado con un modulo de prueba instalado (instalar, consultar, desactivar, desaparecer) |
| Chat | mensajes sin leer | no incluido: el Pulso ya los muestra sin cargar historiales; una fuente duplicaria esa senal |
| Archivos por estado de OCR | - | no incluido: exige leer el esquema de Content Intelligence, que otra sesion esta cambiando |
| Tareas terminadas en un periodo | - | no incluido: la tarea no guarda fecha de cierre |
| Flota «disponible» | - | no incluido: el modulo no define ese estado |
| Cruces entre aplicaciones (tareas de un vehiculo) | - | no incluido: no hay relaciones autorizadas declaradas; la frase se lee en una sola aplicacion y se ofrecen las alternativas |

Comportamiento comun (verificado en el navegador):

- Sugerencias mientras se escribe; si la frase puede ser de varias aplicaciones, se ofrecen las alternativas.
- Continuaciones deterministicas («solo Cisco», «por estado», «ahora por tipo», «mostrar grafica», «tabla», «exportar a Excel», «quitar filtros»). Una consulta independiente nunca hereda filtros; las palabras de otra aplicacion empiezan una consulta nueva.
- Palabra desconocida: se pregunta, no se adivina.
- Grafica sin dimension: se pide elegirla.
- Acciones del resultado: copiar como tabla, exportar tabla (XLSX/CSV) o registros (hasta 5000), informe PDF, «Crear nota» (plantilla fija, sin IA, solo si Notas esta disponible) y abrir la aplicacion. Ninguna accion modifica datos salvo la nota, que exige un clic.

## 4. Operaciones con adjuntos (Q3 y Q3.1)

| Formato | Lectura | Acciones |
| --- | --- | --- |
| XLSX | worker con 256 MB y 20 s; hasta 10 hojas, 5000 filas, 50 columnas, 150 000 celdas | hoja, fila de encabezados (sugerida y elegible, incluida «Sin encabezados»), columna, vista previa, duplicados, vacios, comparacion, exportacion |
| CSV | mismo worker; `, ; tab`; UTF-8 con respaldo Windows-1252 | igual que XLSX |
| PDF con texto, DOCX, TXT, MD | lectores existentes; 12 000 caracteres | texto, identificadores y comparacion |
| PDF escaneado, imagenes | no se leen en el Home | «Guardar en Archivos y reconocer» (explicito) -> Content Intelligence -> la persona elige o corrige los identificadores -> «Preparar busqueda» en Inventario. Nunca crea registros. |

Q3.1:

- Ceros a la izquierda: un numero con formato `00000` se muestra `00123`; se distinguen valor, formato y texto mostrado. No se inventan ceros. Numeros de 15 o mas digitos se marcan como posible perdida de precision y nunca se muestran en notacion cientifica.
- Encabezados: titulos, celdas combinadas (se vacian las secundarias), encabezados en varias filas y tablas sin encabezados; la sugerencia avisa cuando su confianza es baja.
- OCR: se evaluo reutilizar el worker de Content Intelligence para un OCR temporal. No es viable sin migracion (`runly_content.job.file_id` es una clave foranea obligatoria a `file_asset`) y esa sesion esta activa. Se reutiliza su flujo existente: guardar en Archivos y consultar `contentIntelligence.result(fileId)`. Sin segundo OCR, sin cola nueva, sin Groq.

Validaciones de archivo: firma real contra extension, zip bomb, libros con macros rechazados, formulas sin evaluar. Limites del cliente: 5 archivos, 10 MB cada uno, 20 MB en total.

## 5. Seguridad y privacidad

- «No encontrado en tus areas»: un registro que la persona no puede ver y uno inexistente producen la misma fila, el mismo conteo y el mismo mensaje. Aplica a Inventario (alcance por areas), a los catalogos de todas las fuentes (un id de catalogo oculto da el mismo 400 que uno inexistente, con prueba) y a las fuentes del Constructor (sin permiso: la misma respuesta que si la consulta no existiera).
- Disponibilidad por el registro de capacidades: modulo instalado, habilitado en la empresa y permiso de lectura de la propia aplicacion (`inventory.item.read`, `fleet.reports.read`, `purchases.order.read`, `files.assets.read`...). Sin herramienta: 403 y la fuente no aparece en `/home/query/sources`.
- Contrato cerrado: claves de filtro desconocidas, valores fuera de la enumeracion, dimensiones o modulos no declarados y periodos mayores al limite dan 400 antes de tocar datos (verificado contra la API real).
- Constructor: sin SQL, rutas, HTTP ni scripts en el manifiesto; identificadores de metadatos verificados con `^[a-z][a-z0-9_]*$` y columnas reales; valores enlazados; prueba unitaria de que `x' OR 1=1` da 400 y de que el SQL lleva `company_id = $1` primero.
- Compras en modo documental: ninguna fuente lee importes (verificado en pantalla: sin simbolos de moneda).
- Cambio de empresa: el estado de trabajo se sella con la empresa y se oculta en el mismo render; las consultas y las fuentes van por empresa en React Query. Verificado en el navegador con un resultado en pantalla.
- Cero IA: una prueba estatica falla si el camino de consultas importa un proveedor de modelos, turnos de MirAI o un cliente HTTP; en el navegador se cuentan las peticiones a Groq, OpenRouter, Tavily, Ollama, turnos de MirAI y ayuda con IA: 0 en todas las corridas. «Preguntar a MirAI» se ofrece como boton y no envia nada hasta que se pulsa.

## 6. Pruebas

Unitarias (`node --test`), todas pasan:

- `apps/api/src/services/home-query/__tests__/` (`home-query`, `home-attachments`, `home-sources`): 35 junto con `apps/desktop/src/lib/__tests__/universalQuery.test.js` (gramatica con las declaraciones reales del servidor).
- `packages/module-engine` y `packages/module-compiler`: 392 en la corrida combinada con las anteriores, incluida la prueba de documentacion para desarrolladores.

API real (servidor de prueba en 4019, empresa E2E):

- `.e2e/home21-q4-api.mjs`: 37 de 37 (todas las fuentes, rechazos del contrato, exportaciones XLSX/CSV/PDF).
- `.e2e/home21-rme3-queries.mjs`: 9 de 9 (instalar `homeQueries`, consultar, filtro no declarado, exportar, desactivar el modulo, el plan viejo se rechaza). El manifiesto original se restaura siempre.

Navegador (Playwright contra la API 4019 y un Vite 5189 propios, sin proveedor de IA):

| Guion | Resultado |
| --- | --- |
| `.e2e/home21-ui.mjs` (Q2, Inventario) | 16 de 16 |
| `.e2e/home21-ui-extra.mjs` (oscuro, movil, regreso) | 5 de 5 |
| `.e2e/home21-q3-ui.mjs` (adjuntos) | 17 de 17 |
| `.e2e/home21-q5-ui.mjs` (Q4/Q5) | 27 de 27 |

### Validaciones de navegador de Q5

| # | Validacion | Estado |
| --- | --- | --- |
| 1 | Inicio y Pulso presentes | verificado |
| 2 | Flota: vehiculos en mantenimiento | verificado |
| 3 | Flota: continuacion agrupa con el mismo filtro | verificado |
| 4 | Consulta independiente sin filtros heredados | verificado (18 vehiculos) |
| 5 | Flota: grafica por estado | verificado |
| 6 | Desglose de un grupo a sus registros | verificado |
| 7 | Flota: costo de servicios del ano | verificado |
| 8 | Compras: ordenes sin factura | verificado |
| 9 | Compras sin importes | verificado |
| 10 | Exportar registros a Excel | verificado |
| 11 | Tareas: mis tareas vencidas | verificado |
| 12 | Tareas por proyecto | verificado |
| 13 | Calendario: esta semana | verificado |
| 14 | Calendario: horas programadas | verificado |
| 15 | Archivos por tipo | verificado |
| 16 | Modulo RME3 instalado | verificado |
| 17 | Copiar resultado | verificado |
| 18 | Informe PDF | verificado |
| 19 | Crear nota con el resultado (clic explicito) | verificado |
| 20 | Palabra desconocida: pregunta | verificado |
| 21 | Pregunta abierta: MirAI ofrecido, no llamado | verificado |
| 22 | Ctrl+K enfoca el compositor | verificado |
| 23 | Tema oscuro y movimiento reducido | verificado (grafica sin animacion, pastillas sin transicion) |
| 24 | Movil 390 px sin desbordamiento | verificado |
| 25 | Cambio de empresa con resultado en pantalla | verificado |
| 26 | Cero peticiones de IA | verificado |
| 27 | Sin errores de consola | verificado |
| 28 | Cerrar sesion con resultado o adjuntos en pantalla | verificado en el cierre (seccion 13) |
| 29 | Vista previa de PDF adjunto | verificado en el cierre |
| 30 | Adjuntos en movil | verificado en el cierre |
| 31 | MirAI configurado | verificado en el cierre con un proveedor determinista |
| 32 | Texto reconocido de una foto (Content Intelligence) | bloqueado: no hay worker operativo en este entorno (seccion 14) |

## 7. Rendimiento

Medido contra la base de desarrollo remota (unos 84 ms por viaje de red); no representa produccion.

| Medicion | Tiempo |
| --- | --- |
| Reconocimiento de la frase | local, sin red; nunca se agrega por tecla |
| `POST /home/query` desde el navegador | p50 1.06 s, p90 1.42 s, maximo 1.58 s (15 consultas de todas las aplicaciones) |
| Por API | 0.9 a 1.6 s; Inventario agrupado 1.6 s |
| Rechazo de un plan invalido | 0.4 a 0.9 s (antes de tocar datos) |
| `GET /home/query/sources` | una vez por empresa al montar el compositor, cache de 5 min |
| Catalogo del Constructor | como maximo una revision cada 30 s, compartida por todo el servidor |

Casi todo el tiempo es latencia de la base remota (autorizacion por el registro mas la consulta). Las superficies de resultados, graficas (recharts), exportadores y lectores se cargan bajo demanda; el Inicio no los descarga.

## 8. Evidencia visual

Capturas en `.e2e/shots/home21/` (local, no se versiona): `01`-`07` (Inventario), `10`-`12` (tema y movil), `20`-`24` (adjuntos), `30-fleet-maintenance`, `31-fleet-chart`, `32-fleet-cost`, `33-purchases`, `34-tasks`, `35-files`, `36-rme3`, `37-dark-reduced`, `38-mobile-tasks`, `39-after-switch`.

## 9. Dependencias, migraciones y variables

- Migraciones: ninguna. No se tocaron tablas ni el esquema de Prisma.
- Variables de entorno: ninguna nueva. Funciona sin `GROQ_API_KEY`.
- Dependencias: ninguna nueva.
- Contrato del motor: `RME3_FEATURES.homeQueries = 1`. El Developer Hub no la reconoce hasta adoptar un toolchain que la incluya; mientras tanto rechaza definiciones con `homeQueries` (el ERP las acepta). La autenticacion de GitHub Packages devolvio 403 en esta maquina, asi que no se intento ninguna publicacion ni adopcion en el Hub.
- Copias generadas pendientes para cuando se despliegue: `node scripts/sync-help-content.mjs` en `runly-web` y `node scripts/sync-mcp-docs.mjs ../runly-web` en el Hub (la copia del ZIP ya se regenero).

## 10. Publicacion, actualizacion y reversa

- Publicar: con autorizacion del propietario, `git push` de `main` y `pnpm docker:release` (API y web); en cada VPS `./update-local.sh`. No hay pasos de base de datos.
- Verificar despues: `GET /home/query/sources` responde con las fuentes esperadas para un usuario con permisos; una consulta de Flota y una de Inventario en el Home; la consola sin errores.
- Reversa: revertir los commits de la tabla inicial en orden inverso (`41c1fdb9f`, `4d963ded7`, `5fb26faa9`, `302a1fdf8`...) y volver a publicar. Como no hay migraciones, la reversa no toca datos. Un modulo del Constructor con `homeQueries` instalado en una version sin la capacidad simplemente no aparece en el Home.

## 11. Limitaciones conocidas

- `duplicates` solo existe en Inventario y no se combina con otros filtros salvo el estado administrativo.
- Los grupos de Tareas por estado se unen por nombre de columna y no tienen desglose (las columnas son por proyecto).
- Flota: «seguro por vencer» y «proximos servicios» calculan el dia de hoy en UTC (comentario `shortcut:` en el codigo).
- Constructor: un periodo sobre un campo `datetime` compara la fecha en UTC; las filas de lista no enlazan al detalle (cada modulo define sus rutas); solo los grupos de un campo que tambien sea filtro tienen desglose.
- Las fuentes del Constructor tardan hasta 30 s en aparecer o desaparecer despues de instalar o desactivar.
- La paleta Ctrl+K fuera del Home no ofrece consultas.
- El trabajo en pantalla vive en memoria: no sobrevive a recargar la pagina.
- Los conteos ignoran permisos por registro mas finos que los de cada modulo (por ejemplo, Flota cuenta todos los vehiculos vigentes de la empresa, igual que su pantalla).

## 12. Clasificacion por capacidad

| Capacidad | Clasificacion |
| --- | --- |
| Motor determinista y contrato `runly.query/v1` | certificada en local |
| Inventario (consultas, resultados, adjuntos, comparacion) | certificada en local |
| Flota, Compras (documental), Tareas, Calendario, Archivos | certificada en local |
| Continuaciones, graficas, tablas, filtros, informes, exportaciones, nota | certificada en local |
| Adjuntos: XLSX, CSV, PDF con texto, DOCX, TXT; escritorio y movil | certificada en local |
| Invalidacion por cierre de sesion, cambio de usuario, cambio de empresa y permiso retirado | certificada en local |
| Paso explicito a MirAI y cero llamadas en consultas convencionales | certificada en local con proveedor determinista; con Groq real, pendiente de la prueba fisica (seccion 18) |
| `homeQueries` en el ERP (validador, ejecucion, ciclo de vida) | certificada en local |
| `homeQueries` en el Developer Hub y en la documentacion publica | bloqueada: requiere publicar los paquetes y adoptarlos en el Hub (seccion 15) |
| Foto -> Content Intelligence -> identificador -> Inventario | bloqueada: no hay worker operativo en este entorno (seccion 14) |
| Chat sin leer, OCR por estado, cruces entre aplicaciones, tareas terminadas por periodo, Flota «disponible» | fuera de esta version |

## 13. Cierre: validaciones pendientes (navegador real)

Pila propia y aislada: API con `RUNLY_API_PORT=4019`, Vite en 5189 apuntando a ella y, para MirAI, un proveedor determinista local compatible con OpenAI (`.e2e/groq-stub.mjs`, puerto 4099) conectado con `GROQ_BASE_URL`; `CHAT_MIRAI_WEB=false` y sin Tavily. No se llamo a Groq ni a ningun servicio de pago. Un segundo usuario temporal (solo en la empresa E2E, rol con `inventory.item.read`) se creo para el cambio de usuario y de autorizacion y se elimino al terminar (perfil, rol, membresia y cuenta de acceso).

`.e2e/home21-close-ui.mjs`: **23 de 23**.

| Validacion | Resultado |
| --- | --- |
| Seleccion multiple (PDF, XLSX, TXT) y quitar uno | verificado |
| Adjuntar PDF, vista previa del texto y extraccion directa de identificadores | verificado (`FOC2201X1AB`, `DL7HX93`) |
| Cierre de sesion con adjuntos en pantalla | verificado: al volver no queda ningun adjunto ni lectura |
| Cierre de sesion con resultados visibles | verificado |
| Cambio de usuario | verificado: el segundo usuario no ve resultados del primero y `GET /home/query/sources` le devuelve solo `runly.inventory:item` |
| Fuentes sin permiso | verificado: Flota no se ofrece al segundo usuario |
| Permiso retirado a mitad de sesion | verificado: la siguiente consulta responde «No tienes acceso a Inventario en esta empresa.» sin datos |
| Cierre de sesion durante una consulta | verificado: la peticion se cancela (`net::ERR_ABORTED`) y el resultado no aparece al volver |
| Con MirAI configurado, consultas convencionales | verificado: 0 llamadas al proveedor y 0 peticiones generativas |
| Continuidad consulta -> MirAI | verificado: la aclaracion ofrece «Preguntar a MirAI» sin llamarlo; tras el clic, una clasificacion y un turno, y la respuesta aparece en el Home |
| Movil (390 px, tactil): adjuntar, procesar hoja, quitar | verificado, sin desbordamiento ni errores |
| Errores de consola | ninguno |

La invalidacion no depende de ocultar componentes: el cambio de identidad (`AuthProvider.changeIdentity`) cancela las consultas en curso (la consulta del Home pasa la senal de cancelacion) y vacia toda la cache; el cambio de empresa cancela y elimina las consultas de empresa (`clearCompanyQueryCache`); el estado de trabajo se sella con la empresa; y el servidor reautoriza cada peticion (modulo, empresa, permiso) en el momento.

Regresion con MirAI configurado: `home21-ui` 16/16, `home21-ui-extra` 5/5, `home21-q3-ui` 17/17, `home21-q5-ui` 27/27. En las cuatro el proveedor determinista recibio 0 llamadas (las 4 registradas en toda la sesion corresponden a los dos pasos explicitos a MirAI). Ninguna consulta reconocida termino como nota.

Revision del motor (seccion 4 del encargo):

- Los ocho permisos de las fuentes existen y estan activos en la base.
- Modulo instalado, habilitado por empresa y permiso: registro de capacidades (verificado, incluido el modulo del Constructor desactivado).
- Ambitos y permisos por registro: Inventario por areas, Tareas por proyectos visibles, Archivos por la visibilidad de Archivos, Calendario por los eventos de la persona. Flota y Compras se cuentan a nivel empresa, igual que sus pantallas y las herramientas de MirAI (no tienen permisos por registro).
- Campos autorizados: solo los declarados; en el Constructor, ademas, nunca un campo con nombre de credencial (corregido en el cierre, `13e48c724`).
- `homeQueries` solo admite nombres de campo, palabras y etiquetas; cualquier otra clave se rechaza al instalar y en ejecucion. No hay SQL, JavaScript, HTTP ni expresiones.
- La prueba que impide importar proveedores de IA en el camino de consultas se conserva.

Defectos corregidos durante Q5 y el cierre: Enter antes de cargar las fuentes creaba una nota (Q5); graficas con nombres de Inventario (Q5); animaciones sin respetar movimiento reducido (Q5); campos de credencial en `homeQueries` (cierre).

## 14. OCR desde una fotografia: bloqueado

No hay ningun worker de Content Intelligence registrado en este entorno (`runly_content.worker` vacio), asi que el flujo no se puede probar aqui sin sustitutos sinteticos, y no se uso ninguno.

Para probarlo en tu instancia (con el worker de Content Intelligence en marcha y Archivos e Inventario habilitados):

1. En Inicio, adjunta una foto de una etiqueta con numero de serie (boton de clip, pegar o arrastrar).
2. Pulsa «Procesar»: la foto no se lee automaticamente.
3. Pulsa «Guardar en Archivos y reconocer».
4. Espera el texto reconocido (el Home consulta el resultado de Content Intelligence; si el worker no esta conectado, lo dice).
5. Elige el identificador sugerido o corrigelo en el cuadro de texto.
6. Pulsa «Preparar busqueda» y despues «Comparar».
7. Abre la coincidencia; con un usuario sin acceso a esa area, la misma serie debe leerse como «No encontrado en tus areas».

## 15. Compatibilidad entre repositorios

| Repositorio | Estado real (2026-12-04) |
| --- | --- |
| ERP `main` local | `13e48c724` + este documento; 21 commits por delante de `origin/main`, ninguno por detras |
| ERP `origin/main` | `d497efe11`; no contiene Home 2.1 |
| Developer Hub `main` | `302c111`, igual a su `origin/main`; paquetes compartidos fijados en el ERP `fd0ef263a`, que ya incluye `homeSearch: 1` y `homeWidgetPulse: 1` pero no `homeQueries` |
| runly-web | `5ebcad1`; documenta `homeSearch` y `pulse`, no `homeQueries` (correcto: el validador del Hub aun lo rechaza) |

Commits ajenos en el rango sin publicar: Content Intelligence (`77cb55bca`, `7c95b336b`, `3d97a70b5`, `34e877034`, `3f3e2c5d0`, `969ed828c`, `1587d9a3e`) e instalador (`01a24295a`), y otros dos (`7c95b336b`, `77cb55bca`) intercalados con los de Home 2.1. Un push de `main` los publica juntos; separarlos exigiria reescribir historia, que no se hizo. Hay ademas cambios sin commit de otra sesion en `infra/docker/*.Dockerfile`, `package.json` y `pnpm-lock.yaml`; no forman parte de este candidato.

Adopcion de un unico toolchain: si. El Hub ya tiene las capacidades de Home 2.0, asi que una sola publicacion de los paquetes compartidos desde la SHA del candidato incorpora `homeQueries` sin publicaciones intermedias. Paquetes que publica el workflow oficial (`shared-packages.yml` -> `pnpm release:shared`, lista fija en `shared-packages.release.json`): `core`, `module-engine`, `module-compiler`, `ui`, `sdk`, `preview-runtime`, `studio-interchange`, `website-blocks`, todos como `@runly-mx/<nombre>@0.1.0-source.<SHA>`. `@runly/validators` no es un paquete compartido. Contratos RME3: `RME3_FEATURES` gana `homeQueries: 1` sin cambiar las demas; los modulos existentes no cambian (el bloque es opcional) y un toolchain sin la capacidad rechaza la definicion con un mensaje que la nombra.

Acceso al registro: una consulta de solo lectura (`pnpm view @runly-mx/module-engine versions --registry https://npm.pkg.github.com`) devolvio **401 Unauthorized**. No hay `NODE_AUTH_TOKEN` en este entorno y el token de `gh` no tiene `read:packages`. La adopcion en el Hub se detuvo aqui, como se pidio. Publicar no depende de esta maquina: el workflow usa su propio `GITHUB_TOKEN`. Adoptar si: `pnpm shared:adopt` necesita un token con `read:packages` en `NODE_AUTH_TOKEN` (ver `runly-developer-hub/docs/RUNLY_SHARED_PACKAGES.md`).

## 16. Publicacion (cuando la autorices)

Migraciones: **ninguna**. Variables de entorno nuevas: **ninguna** (las de MirAI no cambian). Imagenes del ERP afectadas por Home 2.1: **api** y **web**. Los commits ajenos del rango pueden requerir otras (por ejemplo `content-worker`); `pnpm docker:release:check` lo dice.

Orden:

1. ERP, publicar el codigo: `git push origin main`. La SHA del candidato es la HEAD de `main` en ese momento (`git rev-parse HEAD`).
2. ERP, paquetes compartidos (GitHub Actions, entorno protegido `shared-packages`):
   - prueba: `gh workflow run shared-packages.yml -f revision=<SHA completa> -f publish=false`
   - publicacion: `gh workflow run shared-packages.yml -f revision=<SHA completa> -f publish=true`
   - manifiesto: `gh run download <run-id> -n published-shared-package-manifest` (fuera del checkout del Hub)
3. Hub, adopcion (con `NODE_AUTH_TOKEN` de `read:packages` en el entorno, nunca en la linea de comandos):
   - `pnpm shared:adopt --manifest <manifest-publicado.json>` (opcional antes con `--check-only`)
   - `pnpm shared:clean`, pruebas unitarias e integracion; revisar y commitear locks y manifiestos juntos; push del Hub.
   - despliegue del Hub segun `docs/RUNLY_SHARED_PACKAGES.md` («Camino productivo y VPS», `pnpm prod:release`).
4. Documentacion publica, solo despues de que el validador desplegado del Hub acepte `homeQueries`:
   - runly-web: `node scripts/sync-help-content.mjs` (lee `../runly`); desplegar runly.mx.
   - Hub: `node scripts/sync-mcp-docs.mjs ../runly-web`; commit y push.
5. ERP, imagenes: `pnpm docker:release:check` y despues `pnpm docker:release` (o `pnpm docker:release:api` y `pnpm docker:release:web`).
6. Cada VPS: `./update-local.sh` (vive en el VPS).

Despues de actualizar: entrar con un usuario con permisos, comprobar que `GET /home/query/sources` lista las fuentes esperadas, hacer una consulta de Flota y una de Inventario, y revisar la consola.

Rollback: sin migraciones ni variables, revertir los commits de Home 2.1 en orden inverso (`13e48c724`, `41c1fdb9f`, `4d963ded7`, `5fb26faa9`, `302a1fdf8`, `4cecbfe86`, `763541752`, `58218a882` y sus documentos `4def96536`, `772585dc9`, `e493bf4c1` y este) y volver a publicar las imagenes `api` y `web`. Si los paquetes ya se adoptaron en el Hub, volver a fijar el manifiesto anterior (`fd0ef263a`) con `pnpm shared:adopt`; un modulo con `homeQueries` instalado en una version sin la capacidad simplemente no aparece en el Home.

## 17. Recursos temporales

Eliminados: usuario temporal, servidores 4019, 4099 y 5189. Quedan en la empresa E2E, como datos de prueba: dos conversaciones de MirAI con la respuesta determinista y una nota creada desde un resultado. Los guiones y archivos de prueba viven en `.e2e/` (no se versiona).

## 18. Pruebas fisicas recomendadas tras actualizar

- [ ] Telefono real: consulta, grafica, adjuntar foto y hoja, quitar adjunto, gestos y areas seguras.
- [ ] Groq real con la configuracion autorizada: una sola pregunta a MirAI desde la aclaracion de una consulta.
- [ ] Foto -> Content Intelligence -> Inventario (seccion 14).
- [ ] Usuario con areas restringidas: una serie de otra area se lee como «No encontrado en tus areas».
- [ ] Desactivar y reactivar un modulo del Constructor con `homeQueries` (aparece y desaparece en menos de un minuto).
- [ ] Tema claro y oscuro, y movimiento reducido del sistema.

Candidato de liberacion local listo para autorizar su publicacion. No se publico nada, no se aplicaron migraciones y no se hizo push.
