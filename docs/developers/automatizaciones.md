---
title: Automatizaciones
summary: Automatizaciones de la empresa (módulo Automatizaciones) y de un módulo del Constructor; crean o actualizan registros en Calendario, Notificaciones, Contactos, Inventario, Proyectos, Libro de cuentas, Flota y más cuando pasa algo, sin programar.
order: 4.4
---
Una **automatización** dice: «cuando pase esto, haz aquello en otro módulo». Por ejemplo: al crear una orden de servicio, agendar la visita en el Calendario; al cerrar la orden, avisar a quien la cerró; cuando un vehículo entra a mantenimiento, crear el contacto del taller.

Debajo usa los mismos [servicios entre módulos](/documentacion/desarrolladores/servicios-y-eventos) que un módulo programado a mano: tu módulo nunca toca las tablas de otro módulo; todo pasa por el código del módulo dueño, con sus validaciones y su bitácora.

## Dónde se crean

- **Módulo Automatizaciones** (`runly.automations`, un módulo propio de Runly, no parte de Core ni del Constructor): las automatizaciones **de la empresa**, que no dependen de ningún módulo. Es el lugar para empezar. Necesitas el permiso `automations.manage` (y `automations.read` para verlas). Ahí mismo, en el botón **Conexiones**, se administran los orígenes y destinos permitidos. Más abajo, en «Automatizaciones de la empresa (sin módulo)», están sus diferencias.
- **Pestaña Automatizaciones de un módulo del Constructor**: las que viajan **con tu módulo** y pueden reaccionar a sus propios registros («cuando se guarda un registro de este módulo»). Se publican con el módulo.

Las dos usan el mismo editor, los mismos bloques y los mismos servicios; esta página describe ambas y marca lo que solo existe en una.

## Dos vistas: Lienzo y Formulario

Cada automatización se puede editar de dos maneras, y las dos modifican lo mismo (el interruptor **Flujo | Formulario** está en la tarjeta; se recuerda tu elección):

- **Lienzo** (por omisión): la automatización como bloques conectados con flechas sobre una superficie que puedes mover y acercar (arrastra el fondo; `Ctrl` + rueda o pellizco para el zoom; **Ajustar** muestra todo). Las flechas que salen de una espera o una aprobación son punteadas: ahí todo corre en segundo plano. Haz clic o toca un bloque para editarlo (en pantallas anchas en un panel a la derecha; en pantallas pequeñas se abre desde abajo). Agrega bloques con el **+** de cada flecha, con el cuadro punteado del final o **arrastrando un bloque desde «Agregar bloque»** hasta un «+»; reordena arrastrando el asa del bloque o con `Alt` + flechas; quita un bloque desde el panel o con `Supr` y deshazlo desde el aviso. Lo que no se puede hacer en ese lugar aparece desactivado con la razón.
- **Formulario**: los mismos datos en una lista de campos.

## Crear una automatización

En el módulo **Automatizaciones** (o, para una automatización que viaja con tu módulo, en Builder, sección **Lógica > Automatizaciones**) > *Nueva automatización*. La opción *Cuando se guarda un registro de este módulo* existe solo en el Constructor:

1. **Cuándo**
   - *Cuando se guarda un registro de este módulo*: elige la entidad y el momento (*Al crear*, *Al actualizar* o *Al crear o actualizar*).
   - *Cuando pasa algo en otro módulo*: elige el evento (por ejemplo, «Se actualizó un vehículo de la flota»).
   - *En un horario*: cada hora, día, semana (con día) o mes (con día del 1 al 28) a la hora que elijas, en la zona horaria de la instancia. Opcionalmente, *Para cada registro de* una entidad de tu módulo: la automatización corre una vez por cada registro que cumpla las condiciones (hasta 200 por ejecución).
2. **Solo si** (opcional): hasta 5 condiciones sobre un campo del registro o un dato del evento; deben cumplirse **todas**. Operadores: *Es igual a*, *Es distinto de*, *Contiene* (texto, sin distinguir mayúsculas), *Es mayor que*, *Es menor que*, *Tiene valor* y *Cambió* (solo al actualizar).
3. **Qué hacer**: una o más acciones (hasta 12 bloques) en otros módulos (crear un evento de calendario, enviar una notificación, crear o actualizar un contacto, registrar un movimiento…). Los pasos corren **en orden**. Entre dos acciones puedes agregar una **espera** (de 1 minuto a 30 días, hasta 2 por automatización): los pasos que siguen corren después, en segundo plano. Con *Si un paso falla, seguir con los siguientes* activado, un fallo no detiene los pasos que siguen; sin él (por defecto), los pasos restantes se omiten.
4. **Datos que se envían**: para cada dato de cada acción, de dónde sale su valor.

| Origen | Qué envía |
|---|---|
| Valor fijo | El valor que escribes (texto, número, lista separada por comas, sí/no). |
| Campo del registro / Dato del evento | El valor de ese campo del registro guardado, o ese dato del evento. |
| Texto con campos | Texto con campos entre llaves dobles: `Visita {{folio}} — {{cliente}}`. |
| Id del registro | El id del registro guardado (o el del registro del sistema, en un evento). |
| Usuario que guarda | La persona que guardó el registro (por ejemplo, como destinatario de una notificación). Solo al guardar un registro. |

Los datos de un paso solo pueden venir del registro o evento que dispara la automatización, no del resultado de un paso anterior. Los datos marcados *Obligatorio* deben tener origen. Runly agrega solo el origen (`sourceEntityId`, para que el evento o la notificación sepan de qué registro vienen) y la protección contra duplicados.

## Qué pasa al guardar

- La automatización corre **después** de guardar. Si falla (por ejemplo, el usuario no tiene permiso en el Calendario), **el registro se guarda igual** y la respuesta incluye el resultado:

```json
{ "data": { "id": "…", "folio": "OS-7" }, "automations": [{ "key": "agendar_visita", "ok": false, "error": "No tienes permiso para \"Crear eventos de calendario\"." }] }
```

- Corre con los permisos de **la persona que guarda**: si no puede crear eventos en el Calendario, la automatización tampoco.
- Al crear, la misma automatización no se repite para el mismo registro aunque la petición se reintente. Cada paso tiene su propia protección contra duplicados, así que un evento reintentado no repite los pasos que ya salieron bien.

## Automatizaciones por eventos del sistema

Corren en segundo plano unos segundos después del cambio, **sin una persona**. Por eso solo ofrecen las acciones que no necesitan a alguien detrás: notificaciones, contactos, artículos de inventario, actualizar tareas. Si fallan se reintentan (hasta 8 veces, con espera creciente) y nunca crean duplicados por el mismo evento.

| Evento | Datos disponibles |
|---|---|
| Se creó / actualizó un artículo de inventario | `id`, `name` (y `assetTag` al crear) |
| Se creó un contacto | `id` |
| Se creó una tarea de proyecto | `id`, `projectId`, `title` |
| Se creó / actualizó / canceló un evento de calendario | `id`, `title`, `startAt`, `sourceModule`, `sourceEntityId` |
| Se subió un archivo a Archivos | `id`, `name`, `mimeType` |
| Se creó / actualizó un vehículo de la flota | `id`, `plate`, `status` |
| Se completó una tarea de proyecto | `id`, `projectId`, `title` |
| Se creó un colaborador | `id`, `firstName`, `lastName` |
| Se aprobó / emitió una orden de compra | `id`, `caseId`, `status` |
| Una persona completó un curso | `id`, `courseId`, `learnerId` |

## Probar una automatización

El botón **Probar** abre un diálogo donde escribes (o cargas con **Cargar ejemplo**) los datos del disparador y pulsas **Ejecutar prueba**. Corre el motor real (condiciones «Solo si», caminos Sí/No, plantillas y resultados entre pasos) contra servicios **simulados**: no se crea, avisa ni envía nada de verdad. Las esperas se saltan, las aprobaciones se dan por aprobadas y la llamada a una URL solo se registra. Cada intento queda en la **Consola** de la automatización como una ejecución de tipo *Prueba* (nunca dispara el evento «terminó una automatización»). Endpoint: `POST /modules/:key/automation-test` con `{ automation, data, previous? }` (para las automatizaciones de la empresa `:key` es `system.automations`; requiere el permiso `automations.manage`).

## Encadenar automatizaciones

El evento **Terminó de ejecutarse una automatización** (`automations.run.finished`) se publica cuando una ejecución termina (correcta, parcial, fallida o rechazada), sea de un módulo o de la empresa. Trae `automationKey`, `moduleKey`, `status`, `error`, `durationMs` y `depth`. Úsalo como disparador y filtra con «Solo si» (por ejemplo `automationKey` es `avisar_compra` y `status` es `failed`) para avisar de un fallo o continuar con otro proceso. Para evitar ciclos, una ejecución disparada por este evento hereda `depth + 1` y a partir de 3 niveles ya no se publican más.

## Llamar a una URL

El paso **Llamar a una URL** envía los datos a un servidor externo (por ejemplo, un webhook de otra herramienta):

```json
{ "type": "http", "method": "POST", "url": "https://hooks.ejemplo.com/runly", "body": { "folio": { "from": "field", "field": "folio" } } }
```

- Método `POST`, `PUT` o `PATCH`; la dirección es **fija**, `https`, sin usuario, contraseña ni puerto. Los datos (`body`) usan los mismos orígenes que las acciones.
- El servidor recibe un JSON `{ module, automation, companyId, idempotencyKey, data }` con los encabezados `X-Runly-Idempotency-Key` (para que el receptor evite duplicados) y `X-Runly-Signature: sha256=<HMAC-SHA256 del cuerpo>`. No se pueden definir encabezados propios, porque una definición la ve cualquiera que use el Constructor y no debe llevar credenciales.
- Para verificar la firma, tu servidor necesita la **clave de firma** (una sola para la instancia): quien administra automatizaciones la ve en **Automatizaciones > Conexiones > Enviar > Clave de firma** (con *Mostrar clave*, *Copiar* y *Generar otra*; al generar otra, la anterior deja de servir). Calcula `sha256=` + HMAC-SHA256 del cuerpo **exacto** que recibiste y compáralo con `X-Runly-Signature`. Por API: `GET /automations/http-secret` y `POST /automations/http-secret/regenerate`.
- Solo funciona con **destinos permitidos**: quien administra automatizaciones (`automations.manage`) los registra en **Automatizaciones > Conexiones > Enviar** (en la sección del Builder, el mismo botón, con el permiso `core.modules.manage`). Es una sola lista para toda la instancia. Si el servidor no está en la lista, el paso falla con un mensaje claro y la ejecución queda en el Historial.
- Seguridad: se rechazan direcciones internas o privadas (también si el nombre se resuelve a una), no se siguen redirecciones, hay un límite de 10 segundos y 64 KB, y cualquier respuesta que no sea 2xx cuenta como fallo del paso.
- Se puede usar en cualquier disparador y después de una espera.

## Pedir aprobación

El paso **Pedir aprobación** detiene la automatización hasta que una persona decida:

```json
{ "type": "approval", "approvers": ["<id de usuario>"], "message": "Aprobar la orden {{folio}}" }
```

- Va entre dos acciones, solo uno por automatización, con 1 a 5 personas de la empresa. Los pasos que le siguen corren en segundo plano, como después de una espera.
- Las personas elegidas reciben una notificación y ven la solicitud en **Inicio > Aprobaciones**, donde pueden **Aprobar** o **Rechazar** (con motivo opcional). Basta una decisión; después ya no se puede cambiar.
- Aprobar continúa la ejecución; rechazar la termina como *Rechazada* y los pasos restantes no se ejecutan. Si nadie decide en 7 días, la ejecución se cancela. Cada decisión queda en la bitácora de auditoría.
- Por API: `GET /automation-approvals/mine` y `POST /automation-approvals/:id/decide` con `{ "decision": "approve" | "reject", "comment" }`.

### Acomodar el lienzo

- **Mueve cualquier bloque** arrastrándolo para acomodar el lienzo a tu gusto; el orden del flujo no cambia (para eso se usa el asa del bloque). La disposición se guarda con la automatización y es solo visual.
- El botón **Disposición** (abajo a la izquierda) ofrece *Horizontal*, *Vertical* y *Ordenar* (vuelve a alinear los bloques). Por omisión, el lienzo elige horizontal o vertical según su ancho.
- El **panel de edición** se puede ensanchar arrastrando su borde izquierdo (o con las flechas del teclado) y con el botón *Ampliar panel*; recuerda el ancho que dejaste.

### Usar lo que devuelve un bloque

Cada bloque que crea o cambia algo devuelve datos (por ejemplo, *Crear contactos* devuelve su identificador, nombre, correo y teléfono). Los bloques que van **después** pueden usarlos como si fueran datos del disparador: en «Texto con datos» aparecen como botones *Insertar* («Paso 1 · Identificador») y en los textos se escriben como `{{paso1_id}}`, `{{paso1_name}}`... (el número es el del bloque). En «Un dato disponible» se eligen de la lista. Si una espera o una aprobación los separa, los datos se conservan.

### Consola de ejecución

El botón **Consola** muestra las últimas ejecuciones de la automatización. Al elegir una ves los **datos que llegaron**, y por cada bloque su resultado (correcto, con error, omitido o en espera), cuánto tardó, **qué datos envió**, qué devolvió y, si falló, el **error completo** (copiable). El bloque de cada ejecución seleccionada se marca en el lienzo con una insignia: ✓ correcto, ✗ con error, – omitido. Se actualiza sola mientras está abierta.

## Condiciones Sí / No (dividir el flujo)

Una **condición** parte el flujo en dos caminos: si se cumplen todas sus comprobaciones el flujo sigue por **«Sí»**, si no por **«No»**. Después, los dos caminos **se juntan** en el siguiente bloque. En el lienzo, el camino «Sí» se dibuja arriba (o a la izquierda en vertical) y el «No» abajo; el «+» de cada camino agrega bloques solo a ese camino.

- Comprueba el mismo tipo de condiciones que *Solo si* (igual, distinto, contiene, mayor, menor, tiene valor), sobre un dato del disparador o el resultado de un bloque anterior. «Cambió» no está disponible.
- Hasta **3 condiciones** por automatización; no se pueden anidar (una condición dentro del camino de otra). Cada condición necesita al menos un bloque en alguno de sus caminos y un bloque después, donde se juntan.
- Los bloques del camino que no se tomó se registran como *Omitidos* en la consola («el flujo siguió por el otro camino»), y los pasos de después pueden usar datos de bloques que sí corrieron. Si el flujo espera o pide una aprobación dentro de un camino, al continuar se respeta el mismo camino.
- Al quitar un bloque de un camino, el camino se acorta; al quitar la condición, sus bloques quedan en el flujo principal. Un bloque solo se reordena dentro de su propio camino.

En el archivo, una condición es un paso `{ "type": "branch", "when": <condición o lista>, "yes": N, "no": M }`: los siguientes `N` pasos de la lista son el camino «Sí», los siguientes `M` el camino «No», y el flujo sigue después de ellos. Así los números de bloque (`paso<N>_...`), el historial y las esperas no cambian.

## Consultar un registro

Además de las acciones que crean o cambian algo, un bloque puede **consultar un registro** por su identificador: un artículo (`runly.inventory:items.read`), un contacto (`runly.contacts:contacts.read`), una tarea (`runly.projects:tasks.read`, solo al guardar un registro) o una persona de la empresa (`runly.identity:people.read`, que devuelve `id`, `name` y `email`). Sus resultados se usan después como los de cualquier bloque: por ejemplo, con el `assigneeId` de una tarea, *Ver el nombre y correo de una persona* da `{{paso1_name}}` para el mensaje. En el selector de acciones aparecen en el grupo «Consultar un registro». Las búsquedas que devuelven listas solo se usan en *Para cada uno*.

Los destinatarios (`userIds` de notificaciones y correos, invitados de un evento) también pueden salir **de un dato** que sea un identificador de persona, como el responsable de la tarea: «Usar la persona de un dato». Si el valor no es un miembro de la empresa, se ignora.

## Para cada uno

Un bloque **Para cada uno** busca registros (artículos de inventario, contactos, colaboradores o vehículos), se queda con los que cumplen sus condiciones y hace **de 1 a 3 acciones con cada uno**, hasta 50. Dentro de esas acciones, los datos del resultado actual se escriben `{{elemento_<campo>}}` (`{{elemento_name}}`, `{{elemento_id}}`...) y aparecen primero en los selectores; también se puede usar todo lo anterior al bloque. Después del bloque, `{{paso<N>_count}}` dice cuántos se procesaron bien.

- Si una acción falla con un resultado, sigue con los demás; el bloque queda *con error* y la consola muestra cuántos fallaron y los primeros errores.
- Cada acción por resultado tiene su propia protección contra duplicados (`<base>:<bloque>:<id del resultado>:<acción>`): un reintento no repite lo que ya salió bien.
- No puede ir dentro del camino de una condición, y sus acciones no pueden ser esperas, aprobaciones, condiciones ni otro *Para cada uno*.

En el archivo: `{ "type": "loop", "service": "runly.inventory:items.search", "args": { ... }, "when": <condición sobre los campos del resultado>, "do": [ { "service": ..., "args": ... } ] }`. Los campos de cada resultado son los `itemReturns` del servicio de búsqueda (ver Servicios). *Probar* usa un resultado de ejemplo.

## Duplicar, exportar e importar

En el módulo **Automatizaciones** cada tarjeta (y el menú «Más opciones» del editor) ofrece:

- **Duplicar**: abre una copia sin guardar, llamada «Copia de ...», **en pausa** y con su propia URL de webhook (se crea al guardar). Conserva destinatarios y aprobadores, porque es la misma empresa.
- **Exportar a archivo**: descarga `nombre.runly-automation.json` con el flujo (disparador, bloques, condiciones y disposición del lienzo). El archivo **no** incluye identificadores, la URL secreta del webhook ni el historial, y siempre queda en pausa.
- **Importar** (botón de la lista): lee un archivo exportado, aunque venga de otra empresa o instancia, y abre el borrador para que lo revises antes de guardar. Como las personas pertenecen a la empresa que exportó, **se quitan los destinatarios y aprobadores**: hay que volver a elegirlos. Los archivos de una versión más nueva de Runly o que no sean una automatización se rechazan con un mensaje.

Al guardar se valida igual que cualquier automatización, y los permisos de servicio se autorizan en ese momento. Una llamada HTTP importada solo funciona si su servidor está en la lista de destinos de la instancia.

## Enviar correos y generar reportes

Tres bloques de acción pensados para las automatizaciones de la empresa (también se pueden autorizar a un módulo que reaccione a eventos):

- **Enviar correos** (`runly.notifications:email.send`): elige a las personas de la empresa en *Destinatarios* y/o escribe una dirección en *Correo externo* (hasta 20 en total). Usa el correo de la empresa o del sitio web y, si no hay, el de la plataforma; si ninguno está configurado, el paso falla con un mensaje claro en la consola. *Asunto* y *Mensaje* aceptan datos con `{{campo}}`; el mensaje es texto plano. *Archivo adjunto (id)* adjunta un archivo de Archivos (máx. 10 MB).
- **Generar documentos desde plantillas** (`runly.documents:documents.generate`): elige el *Tipo de documento*, el registro de origen (*sourceId*) o, para el documento general, los *Valores* como objeto JSON, y opcionalmente la plantilla y la salida (PDF). Usa la plantilla predeterminada de la empresa si no eliges una. El paso devuelve `paso<N>_id` y `paso<N>_name`; el identificador sirve de *Archivo adjunto* en un correo.
- **Generar reportes CSV o Excel** (`runly.files:report.generate`): elige *Qué incluye el reporte* (contactos, inventario o vehículos de la flota), el formato y, opcionalmente, un texto para filtrar. El archivo se guarda en Archivos de la empresa y el paso devuelve `paso<N>_id` y `paso<N>_name`.

Para mandar el reporte por correo, pon primero el bloque de reporte y en el correo usa como *Archivo adjunto* el dato «Identificador» de ese paso (`{{paso1_id}}`). Por seguridad, las automatizaciones de la empresa envían como máximo **200 correos por hora**; al llegar al límite el bloque falla con un mensaje claro. Si el módulo Automatizaciones se desactiva para la empresa, nada de lo suyo se ejecuta (eventos, webhooks, horarios ni esperas).

El CSV lleva marca de orden de bytes para que Excel respete los acentos, y las celdas que parecen fórmulas se neutralizan.

## Publicar en un canal de chat

El bloque **Publicar mensajes en un canal de chat** (`runly.chat:messages.post`) envía un mensaje a un canal de la empresa: *Canal* es el nombre exacto del canal (o su id), *Mensaje* acepta datos con `{{campo}}`, y *Título* y *Enlace* son opcionales. El mensaje aparece con la insignia **Integración** y el nombre del módulo que lo envía; no es una persona, no aparece en listas de usuarios y **no dispara automatizaciones** (así no hay ciclos). Hay un límite de 30 mensajes por minuto por canal.

Para sistemas externos, los administradores de un canal crean una **integración** en la información del canal (*Integraciones*): Runly entrega una dirección secreta que se muestra una sola vez y se puede regenerar, desactivar o eliminar.

```bash
curl -X POST "https://tu-instancia/public/chat-hooks/<token-secreto>"   -H "Content-Type: application/json"   -d '{"title":"Deploy listo","text":"Versión 1.2 en producción","fields":[{"label":"Rama","value":"main"}],"link":"https://ejemplo.com/r/12"}'
```

- Cuerpo JSON de hasta 32 KB: `text` (hasta 4000 caracteres), `title`, `link` (`https`/`http` o una ruta de Runly), hasta 10 `fields` con `label` y `value` y hasta 3 `buttons`: `{ "label", "url" }` se muestra como botón de enlace y `{ "label", "value", "style" }` (`primary`, `danger` o por defecto) es un botón propio, solo disponible si la integración tiene una **dirección de respuesta** (https, en la lista de destinos permitidos; se configura en la información del canal > Integraciones > «Respuesta a botones»). Al presionar un botón propio, Runly envía a esa dirección un POST firmado (`X-Runly-Signature`) con `{ event: "button", messageId, conversationId, actionId, label, value, user: { id, name } }` y cierra la tarjeta. Debe haber al menos uno de texto, título o campos. Los enlaces inseguros se descartan y un webhook no puede crear botones de aprobar o rechazar.
- Respuestas: `201` publicado; `400` si el JSON no es válido o el mensaje queda vacío; `404` si la dirección no existe, está desactivada o el canal está archivado; `413` si supera 32 KB; `429` si pasa de 30 mensajes por minuto.
- La dirección es la llave: trátala como una contraseña y regenérala si se filtra.

## Aprobar desde un canal de chat

En el paso **Pedir aprobación** puedes escribir un **canal** (nombre exacto): la solicitud también se publica ahí como una tarjeta con los botones **Aprobar** y **Rechazar**. Solo quienes aprueban pueden usarlos; la primera decisión cierra la tarjeta para todos ("Aprobado por Ana"). La notificación y el widget de Inicio siguen funcionando, y si el canal no existe el paso continúa sin tarjeta. En la definición: `{ "type": "approval", "approvers": [...], "message": "...", "channel": "aprobaciones" }`.

## Recibir datos de otro sistema (webhook)

Una automatización de la empresa puede empezar cuando **otro sistema te envía un mensaje**. En el lienzo elige el disparador «Cuando otro sistema me envía datos»; al guardar, Runly le asigna una **URL secreta**:

```bash
curl -X POST "https://tu-instancia/public/hooks/<token-secreto>"   -H "Content-Type: application/json"   -d '{"cliente":{"nombre":"Ana"},"total":1250}'
```

- El cuerpo debe ser un **JSON** de hasta 64 KB. Los datos anidados se aplanan: `cliente.nombre` llega como el campo `cliente_nombre` (hasta 3 niveles y 100 campos; las listas llegan como texto JSON).
- **Campos que recibe**: envía un mensaje de prueba y aparece en el panel como «Último mensaje recibido»; con *Usar los campos de este mensaje* quedan declarados y puedes usarlos en condiciones y en los datos de los demás bloques (por ejemplo `Pedido de {{cliente_nombre}}`).
- Respuestas: `202` recibido (se procesa en segundo plano, con reintentos); `400` o `415` si no es un JSON válido; `403` si el origen no está permitido; `404` si la URL no existe o la automatización está pausada; `413` o `429` si pasa de 64 KB o de 60 mensajes por minuto.
- **Seguridad**: la URL es la llave; trátala como una contraseña y genérala de nuevo con *Generar otra* si se filtra (la anterior deja de funcionar al instante). Además, un administrador puede limitar **de dónde** se aceptan mensajes con la lista de **orígenes permitidos** (IP o redes como `203.0.113.0/24`) en **Conexiones**; si está vacía, acepta a cualquiera que tenga la URL. Detrás de un proxy, configura `RUNLY_TRUSTED_PROXIES` para que se use la IP real.
- Los pasos que siguen corren en segundo plano, igual que con un evento. Por API: `GET /automations/:key/webhook/events`, `POST /automations/:key/webhook/regenerate`, `GET|PUT /automations/webhook-origins`.

## Conexiones externas

El botón **Conexiones** (arriba en el módulo Automatizaciones, y en el editor de cada automatización) reúne las dos direcciones: de quién aceptas mensajes (**orígenes permitidos**, para recibir) y a quién puede enviar Runly (**destinos permitidos**, para el bloque «Llamar a una URL» y para las respuestas de los botones del chat), con un esquema y ejemplos de lo que se envía y se recibe. En el módulo Automatizaciones las ve y modifica quien tiene `automations.manage`; en el Constructor las modifica quien administra módulos (`core.modules.manage`). Por API: `GET|PUT /automations/http-hosts` y `GET|PUT /automations/webhook-origins`.

## Esperas y horarios

Las esperas y los horarios los ejecuta el **worker** (el proceso en segundo plano de Runly), no la petición del usuario. Por eso:

- Los pasos **después de una espera** y los de una automatización **por horario** solo ofrecen acciones que no necesitan a una persona detrás (las mismas que las automatizaciones por eventos). El dato *Usuario que guarda* sí se puede usar después de una espera: se guarda al momento de esperar y solo aporta valores (por ejemplo, a quién notificar), no permisos.
- Al llegar a una espera se guarda una copia de los datos del registro (hasta 64 KB) y la ejecución queda **En espera** en el Historial con la fecha en que continúa. Se puede **cancelar la espera** desde el Historial; los pasos que siguen ya no se ejecutan. Si la espera falla, se reintenta hasta 8 veces con espera creciente.
- Cada paso conserva su protección contra duplicados: un reintento nunca repite pasos que ya salieron bien ni encola dos veces la misma espera.
- Un horario dispara a lo sumo **una vez** la última ocurrencia pendiente si el servidor estuvo apagado; nunca acumula una cola de ejecuciones atrasadas.
- Si el módulo o la empresa están desactivados cuando toca continuar, la espera se reintenta y se da por fallida pasadas 24 horas.
- Un módulo publicado antes de que existieran las esperas debe **volver a publicarse** para usarlas; mientras tanto la espera falla con ese aviso.

## Historial de ejecuciones

Cada vez que corre una automatización (al guardar un registro o por un evento) queda una fila en el **Historial** de la sección, una vez publicado el módulo: resultado (*Correcta*, *Parcial* si algún paso falló y otro salió bien, *Falló*, *En espera*, *Cancelada*), momento, duración, el error y el resultado de cada paso (ok, falló u omitido). Se puede filtrar por automatización y resultado, y se conservan 90 días. Consultarlo requiere poder administrar módulos. Por API: `GET /modules/:key/automation-runs?automation=&status=&limit=`; las esperas pendientes con `GET /modules/:key/automation-jobs` y se cancelan con `DELETE /modules/:key/automation-jobs/:id`.

## Automatizaciones de la empresa (sin módulo)

No hace falta crear un módulo para automatizar: en el módulo **Automatizaciones** (`runly.automations`, un módulo propio de Runly con su menú, sus permisos y su ayuda) quien tenga el permiso `automations.manage` crea automatizaciones que pertenecen a la empresa activa. Usan las mismas tarjetas, condiciones, pasos, esperas, aprobaciones, llamadas HTTP, *Probar* e *Historial* que las del Constructor, con estas diferencias:

- El disparador es **un evento del sistema** (los de la tabla de arriba), **un horario** sin registros, **un mensaje de otro sistema** (webhook) o **una fecha de un registro**. No existe «cuando se guarda un registro» porque no hay una entidad de por medio.
- **Fecha de un registro**: `{ "type": "date", "source", "offsetDays", "at", "when" }`. Cada día a la hora `at` (zona horaria de la instancia) busca los registros cuya fecha es hoy menos `offsetDays` (`-3` = tres días antes, `0` = el mismo día, `2` = dos días después; de -60 a 60) y corre **una vez por registro** (hasta 200 al día; no se repite para el mismo registro y día). Fechas disponibles (`source`): `purchases.invoice.due` (facturas de compra sin pagar), `purchases.order.expected` (órdenes aprobadas o emitidas sin recibir por completo), `projects.task.due` (tareas sin completar), `fleet.insurance.expiry` (pólizas activas) y `hr.employee.anniversary` (aniversario de ingreso de colaboradores activos). Cada una trae sus datos y su enlace «Abrir el registro», como un evento.
- **Cuándo está activa** (opcional): `"active": { "from": "AAAA-MM-DD", "until": "AAAA-MM-DD" }` hace que solo corra en esos días (zona horaria de la instancia), por ejemplo una respuesta de vacaciones. `"once": { "field", "hours" }` evita que corra dos veces para el mismo valor de un dato del disparador en ese tiempo (de 1 a 720 horas), por ejemplo una respuesta por `conversationId` al día. Las condiciones sobre datos de persona (`recipientId`, `assigneeId`, `senderId`...) eligen a la persona en lugar de escribir su identificador.
- **Llamadas y chats**: con `calls.recording.ready` → `runly.calls:transcripts.request` se transcribe cada llamada grabada (la transcripción no usa MirAI); con `calls.transcript.ready` → `runly.calls:minutes.generate` → *Para cada uno* sobre `runly.calls:participants.search` → `runly.notifications:email.send` (`to` = `elemento_email`, cuerpo `paso1_text`, adjunto `paso1_id`) se manda la minuta a cada participante con correo. Sin MirAI, `mode: "auto"` escribe una minuta sin IA. Con `chat.external.message.received` o `chat.direct.message.received` → `runly.chat:conversations.reply` se contesta en automático (bienvenida, fuera de horario con `localHour`/`localWeekday`, vacaciones). «Nueva automatización» trae estos casos como ejemplos.
- **Reintentos**: si un bloque falla porque otro módulo o sistema no respondió (error 5xx, 429 o de red), la ejecución queda *Reintentando* y vuelve **desde ese bloque**, con los mismos datos, a 1, 5, 15 y 60 minutos (hasta 5 veces). Un error de permisos o de datos (4xx) no se reintenta: la ejecución queda *Falló*, quien creó la automatización recibe un aviso (uno por hora como máximo) y en la consola aparece **Reintentar desde el bloque N** para cuando se corrija (`POST /automations/:key/runs/:runId/retry`). Con `"retry": false` (interruptor «Reintentar sola») no hay reintentos automáticos; con `onError: "continue"` tampoco, porque el flujo no se detiene. Una automatización que falla ya no hace que el evento se entregue otra vez a las demás, y si el evento llega de nuevo por otro motivo, las que ya corrieron no se repiten.
- Los pasos solo ofrecen las acciones que no necesitan a una persona detrás, porque todo corre en segundo plano.
- La pantalla es una **lista** (cada automatización con un esquema de su flujo, su estado y su última ejecución) y cada una se abre en un **editor a pantalla completa** con barra superior (nombre, activa, conexiones, probar, historial, guardar). Si tiene errores, se muestran arriba con el bloque que hay que corregir. Guardar autoriza los servicios que usa para esa empresa (y quita los que ya no se usan). Hasta 50 por empresa.
- El Historial y las esperas pendientes se consultan con la clave `system.automations`: `GET /modules/system.automations/automation-runs` y `.../automation-jobs`.

Por API: `GET|POST /automations`, `PUT|DELETE /automations/:key` y `GET /automations/catalog`, con el mismo formato de `automations[]` de una definición (`key`, `label`, `enabled`, `trigger`, `steps`, `onError`).

## Autorización al publicar

La sección muestra qué servicios usará el módulo. Al **publicar**:

- Si puedes administrar módulos (`core.modules.manage`), publicar los autoriza.
- Elegir un servicio en el editor **no concede nada**: el registro de capacidades marca `grantable` solo a quien puede autorizar, y el servidor vuelve a comprobar el permiso al publicar (el cuerpo de la petición no puede forzarlo).
- El diálogo de publicación lista de antemano los servicios que se autorizarán (`serviceGrants.willAuthorize` en `GET /module-builder/projects/:id/publish-impact`) o los que quedarán pendientes (`serviceGrants.pending`).
- Si no, el diálogo avisa que quedan **pendientes** y un administrador los autoriza en **Módulos > detalle del módulo**. Mientras tanto la automatización responde `service_not_granted`.

Al quitar una automatización y volver a publicar, se retira la autorización del servicio que ya no se usa. Lo que ya creó en otros módulos se conserva.

## En el paquete

El Constructor genera `api/automations.js` (las automatizaciones y su lógica), `api/events.js` (si hay automatizaciones por eventos) y agrega `consumes` y `events.subscribes` al manifiesto. No los edites a mano: se reescriben al publicar. En [modo desarrollador](/documentacion/desarrolladores/flujo-zip) el módulo ya es código: usa los servicios directamente.

Formato en la definición (`automations`): `trigger.when` es una condición o una lista de condiciones; `steps` es la lista de acciones (`{ service, args }`) y `onError` es `"stop"` (por defecto) o `"continue"`. El formato anterior con una sola `action` se sigue aceptando y se trata como un paso. No se puede usar `action` y `steps` a la vez.

Un disparador por horario se declara así: `trigger: { type: 'schedule', every: 'hour' | 'day' | 'week' | 'month', at: '08:00', weekday: 1, day: 15, entity?, when? }` (`at` no aplica a `every: 'hour'`; `weekday` 0 = domingo; `day` de 1 a 28). Una espera es un paso `{ type: 'delay', amount: 3, unit: 'minutes' | 'hours' | 'days' }`; esperas y aprobaciones no pueden ser el primer ni el último paso ni ir una junto a otra. El manifiesto del módulo lista los horarios en `schedules`.

La disposición del lienzo vive en `ui` de la automatización: `{ layout: 'horizontal' | 'vertical' | 'free', trigger?: {x,y}, conditions?: {x,y}, steps?: [{x,y} | null, ...] }` (posiciones en el mismo orden que `steps`; no afecta a la ejecución).

Límites: hasta 20 automatizaciones por módulo, 12 bloques (las esperas y las condiciones cuentan), 3 condiciones Sí / No y 5 condiciones por disparador, 2 esperas y 1 aprobación por automatización, y 20 datos por llamada HTTP.

## Flujos conectados (Fase 3)

**Resultados entre pasos.** Dale un `id` estable a un paso (`"id": "contacto"`, minúsculas, números y `_`). Los pasos posteriores leen su resultado con `steps.contacto.name`, en plantillas (`{{steps.contacto.name}}`), en condiciones y en argumentos con `{ "from": "ref", "ref": "steps.contacto.id" }`. Una referencia completa conserva el tipo (número, booleano, id); en plantillas todo se convierte a texto. Solo se puede referir un paso **anterior** de la misma rama: una referencia a un paso futuro, a otra rama o a un dato que el servicio no devuelve se rechaza al validar (`AUTOMATION_REF_UNAVAILABLE`). Si en ejecución la referencia no existe (por ejemplo, el paso se saltó por una condición), el paso falla; nunca se usa un vacío en silencio. Los pasos numerados `paso<N>_<dato>` de las versiones anteriores siguen funcionando.

**Condiciones con expresiones.** Un bloque Sí / No acepta `when: { expression: 'steps.contacto.type == "company" AND importe > 1000' }`, el mismo lenguaje de las fórmulas. Los decimales guardados como texto se comparan como números cuando el campo se usa en una comparación u operación numérica. Una expresión que no se puede evaluar cuenta como «no se cumple», nunca como éxito.

**Disparador por acción.** `trigger: { type: 'action', entity, action }` inicia la automatización desde el botón; la acción debe incluir el paso `{ op: 'automation', key }`. El flujo recibe el registro, los parámetros declarados como `input.<clave>` y `action.key`, `action.executionId`, `selected.count`, `user.id` y `company.id`; nada más de la petición. Antes de una espera los servicios corren **como la persona** que pulsó el botón; al reanudar, el worker vuelve a comprobar que conserva los permisos que el botón exigía (si no, el trabajo falla con `PERMISSION_REVOKED` y no sigue), y solo usa servicios que pueden correr sin persona.

**Persistencia.** Los resultados (`steps.*`), la identidad y el resguardo de permisos se guardan en el trabajo pendiente: sobreviven a reinicios del worker, esperas y aprobaciones. La ejecución de la acción es idempotente por empresa + persona + entidad + acción + clave; reutilizar una clave con otro contenido responde `422 IDEMPOTENCY_KEY_REUSED`.

**Garantías por modo.** Los efectos externos de una acción (automatizaciones, servicios de otros módulos, notificaciones) se inician **después** de confirmar la transacción de los datos; los eventos propios (`emit`) se escriben en la bandeja de salida dentro de la misma transacción (si se revierte, no se emite nada). Una automatización por evento o espera es **al menos una vez**: cada paso lleva una clave de idempotencia derivada de la ejecución, pero un servicio externo puede recibir un reintento tras un corte.
