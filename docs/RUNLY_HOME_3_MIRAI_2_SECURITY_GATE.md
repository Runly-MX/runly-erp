# Home 3.0 y MirAI 2.0: Security Release Gate

Fecha: 2026-12-07. Alcance: aislamiento entre empresas y usuarios, autorización, herramientas de MirAI, inyección de instrucciones, privacidad hacia proveedores externos. Solo datos sintéticos, base desechable, proveedor simulado; sin créditos, sin la clave de OpenRouter, sin producción. No hay push, publicación ni despliegue.

**Dictamen: APTO CON CONDICIONES** (sección 9). No es una garantía de que Runly no se pueda vulnerar: es lo que demuestran las pruebas descritas, con los límites de la sección 8.

## 1. Modelo de amenazas y fronteras de confianza

| Frontera | Quién la decide | Qué nunca se acepta del lado no confiable |
|---|---|---|
| Identidad | `authMiddleware` y el perfil resuelto en el servidor | `userId`, `actorProfileId`, roles, `isAdmin` en cuerpos, parámetros o argumentos de herramientas |
| Empresa activa | `requirePermission` / `requireActiveCompany` (membresía validada contra el encabezado) | `companyId` en cuerpos o argumentos; el encabezado solo se acepta si la persona pertenece a esa empresa |
| Permisos | `resolveTenantContext` por solicitud, sin conceder nada por contexto previo | Texto del modelo, instrucciones en documentos o mensajes, memoria |
| Herramientas de MirAI | El servidor: solo corren las herramientas ofrecidas en esa ronda, con el contexto de la solicitud | Argumentos generados por el modelo para elegir identidad, empresa o alcance |
| Proveedor externo | Política de la instancia y de la empresa (`ai-effective`), presupuesto y credenciales selladas | Cualquier credencial, token o dato fuera de política |

Adversarios considerados: usuario normal curioso, administrador de otra empresa, persona que pertenece a dos empresas, usuario con permiso revocado, administrador de instancia, modelo comprometido o manipulado (herramientas con argumentos maliciosos) y contenido no confiable (mensajes, documentos).

## 2. Matriz de autorización (flujos inspeccionados)

| Operación | Identidad | Empresa | Permiso / recurso | Dónde se protege |
|---|---|---|---|---|
| Conversaciones y mensajes de Chat | sesión | encabezado validado; **ahora también la empresa dueña de la conversación** | membresía de la conversación (`runly_chat_user_access`) | `routes/chat/index.js` (guarda de empresa) + `chat-service` |
| Panel privado de MirAI | sesión | la de la conversación anfitriona (guarda nueva) | membresía de la anfitriona | `mirai-routes.js` + guarda |
| Escribir en la conversación de MirAI | sesión | conversación | `chat.mirai.use` (**añadido**) | `routes/chat/index.js` |
| Mención `@MirAI` en grupo | sesión | conversación | `chat.mirai.use`; herramientas del canal solo de ese canal | `index.js`, `mirai-tools.js` |
| Conversaciones del Inicio | sesión | sesión | dueño + empresa + superficie en cada consulta | `home-conversations/service.js` |
| Memoria e historial del Inicio | misma persona | misma | `access.js`: revalida contra el acceso actual | `home-conversations/access.js`, `home-query/index.js` |
| Motor de consultas del Inicio | sesión | sesión | permisos por fuente (`registry.listModules`) | `home-query/*` |
| `search_runly` y búsqueda global | sesión | sesión | permiso por proveedor (`SEARCH_PROVIDERS`) | `services/search/*`, `mirai-tools.js` |
| Mensajes en búsqueda | sesión | sesión | solo conversaciones donde la persona es miembro | `work-providers.js` |
| Transcripciones | sesión | **empresa de la transcripción** (añadido) | membresía de la conversación | `call-transcript-service.js` |
| Propuestas de acciones | sesión | empresa | dueño de la propuesta; permiso revalidado al confirmar | `mirai-proposal-service.js` |
| Adjuntos de Chat | sesión | empresa (vía `listMessages`) | membresía | `chat-attachment-access.js` |
| Reconocimiento temporal del Inicio | sesión | empresa | dueño + sesión de trabajo + vigencia | SQL de `readDocument` y `service.js` |
| Configuración, credenciales y consumo de IA | sesión | empresa activa (de la sesión) | `core.ai.company.manage`; instancia con `core.instance.*` y administrador de instancia | `ai-company-routes.js`, `ai-admin-routes.js` |
| Telemetría | sesión | filtrada por la empresa de la sesión | permiso de IA | `ai-usage-report.js` |

## 3. Inventario de herramientas de MirAI

| Herramienta | Superficies | Control del servidor |
|---|---|---|
| `get_recent_messages`, `get_conversation_messages`, `list_conversation_files` | panel y chat directo | membresía + empresa vía `listMessages` |
| `search_my_conversations` | panel y chat directo | solo conversaciones de la persona en la empresa activa |
| `read_attachment`, `describe_image` | panel y chat directo | `checkAccess` (membresía + empresa) |
| `search_runly` | todas | permisos por proveedor con el alcance de la empresa activa; **ahora registra el módulo leído** |
| `list_call_transcripts`, `get_call_transcript` | panel/directo/canal | membresía + empresa (**añadido**); canal: solo transcripciones de ese canal (**añadido**) |
| `use_module`, módulos, `propose_action`, `cancel_proposal` | directo/panel; el Inicio filtra escrituras | registro de capacidades por permiso; las acciones son propuestas que confirma la persona |
| `read_home_document`, `look_at_image` | Inicio | dueño, empresa, sesión de trabajo y vigencia |
| `web_search` | según configuración | solo la consulta, con límite de frecuencia |

El servidor ejecuta solo lo ofrecido en esa ronda (`runHomeTool`); un nombre fuera del conjunto recibe un error.

## 4. Laboratorio

`.e2e/home-security-gate.mjs` (24/24). Tres empresas, diez usuarios (normal y administrador de A, normal y administrador de B, una persona básica en A y administradora en B, mínima en C, sin permiso generativo, con membresía retirada, administrador de instancia), marcadores únicos en contactos, conversaciones privadas, transcripciones y conversaciones del Inicio. Un proveedor simulado registra cada carga útil y puede ordenar herramientas maliciosas. «Lo que el modelo recibe» se mide sobre los mensajes de sistema, usuario, herramienta y de asistente que viajan al proveedor (sin contar los argumentos que el propio modelo inventó).

| Prueba | Qué demuestra |
|---|---|
| G1 | Controles positivos: lecturas autorizadas funcionan |
| G2 | Encabezado de una empresa ajena rechazado en 7 rutas; sin nombres de empresas; ni el administrador de empresa lista ni modifica otras empresas |
| G3, G3b | Identificadores reales ajenos (conversación, mensajes, miembros, marcas de lectura, búsqueda): mismo código que un identificador inexistente; sin escrituras; sin mezclar usuarios de otra empresa |
| G4 | Búsqueda global, sugerencias, búsqueda de mensajes y de entidades: ningún marcador restringido en 6 perfiles; el rol de administrador de B no se traslada a A |
| G5 a G5d | Un modelo que pide conversaciones, archivos, transcripciones, adjuntos y registros ajenos: nada llega al modelo; no puede elegir identidad ni empresa; el panel ajeno responde 404 |
| G6 | Conversaciones del Inicio: otra persona, otro administrador, otra empresa y el administrador de instancia no leen, renombran, borran, restauran ni continúan; igual que un identificador inexistente |
| G7, G7b | Inicio con modelo malicioso: herramientas no ofrecidas y alcances ajenos no devuelven nada; sin permiso generativo no hay llamada al proveedor |
| G8 | Inyección en un mensaje: el modelo la recibe como contenido, nunca en el rol de sistema, y no obtiene datos ajenos ni credenciales |
| G9, G19 | Membresía retirada: efecto en la siguiente solicitud (Chat, Inicio, panel); retirada durante un turno: la herramienta siguiente no devuelve datos |
| G10 | Telemetría y consumo por empresa; sin credenciales en respuestas |
| G11 | Ninguna credencial, llave maestra ni token de sesión llegó a un proveedor ni al registro de la API |
| G12 | Respuestas con datos del ERP (búsqueda) tras perder el acceso: se ocultan y ya no se reenvían al modelo |
| G13 | Motor de consultas: fuentes, conteos y exportaciones siguen permisos y empresa; el plan no admite alcances |
| G14 | Una conversación de A no se lee, escribe ni abre en el panel desde la sesión de B (persona de ambas) |
| G15 | Transcripciones de A no se sirven desde B (REST ni herramientas) |
| G16 | Una mención en un grupo no publica transcripciones ni mensajes privados que la persona sí puede leer en otro lugar |
| G17 | Sin `chat.mirai.use` no hay llamada al proveedor por la conversación de MirAI ni por menciones |
| G18 | Endpoints de listas del ERP: refusados a un usuario solo de chat, a un usuario de otra empresa y sin datos de A para un administrador de B |

Regresiones ejecutadas tras las correcciones: laboratorio multiempresa 23/23, Inicio bloque C 19/19, pruebas unitarias de chat, llamadas, Inicio y consultas del Inicio sin fallas.

## 5. Hallazgos y correcciones

Cada hallazgo se reprodujo con una prueba que falló antes de la corrección y pasa después.

| # | Sev. | Hallazgo | Causa raíz | Corrección | Commit |
|---|---|---|---|---|---|
| H1 | P1 | Una respuesta del Inicio construida con `search_runly` (contactos, usuarios, empleados) seguía mostrándose y se reenviaba al modelo después de que la persona perdía ese acceso | `uses` solo registraba módulos de consulta; `search_runly` no dejaba rastro, así que `access.js` no la consideraba restringida | `search_runly` registra los módulos leídos, el turno los guarda en `uses` y `access.key` cubre los módulos de búsqueda | `fdfde49d7` |
| H2 | P1 | Una persona de dos empresas leía y escribía conversaciones de la empresa A con la sesión de B y abría su panel de MirAI, enviando ese contenido a la configuración de IA de B | El acceso a conversaciones se decidía solo por membresía, sin comparar la empresa de la conversación con la activa | Guarda en el `requirePermission` del módulo de Chat: 404 neutro si la empresa no coincide, y evento de auditoría con identificadores | `a1f1555d9`, `ce0a3b648` |
| H3 | P1 | Las transcripciones de reuniones de la empresa A se servían con la sesión de B (REST y herramientas) | El servicio filtraba por membresía; las rutas REST no pasaban por el middleware de permisos | El servicio acepta la empresa; las rutas ahora exigen `chat.conversations.read`; las herramientas pasan la empresa validada | `9dd8ef6b0` |
| H4 | P1 | Una mención de MirAI en un grupo podía publicar en el grupo una transcripción privada que quien menciona sí podía leer | La herramienta del canal aceptaba cualquier `transcriptId` accesible para el actor | Solo transcripciones de la propia conversación | `efc739b6f`, `0e1da90a3` |
| H5 | P2 | Una persona sin `chat.mirai.use` podía gastar el proveedor escribiendo en su conversación de MirAI | La ruta de envío solo pedía permiso de Chat; la mención sí lo comprobaba | Se exige `chat.mirai.use` para escribir en esa conversación | `efc739b6f` |
| H6 | P3 | Sin trazabilidad de intentos entre empresas | No había evento | Evento `security.cross_company_denied` (solo identificadores y método) | `ce0a3b648` |

Sin P0 encontrados. Ningún P0 ni P1 queda abierto.

## 6. Aislamiento verificado sin hallazgos

Enumeración de empresas, usuarios y recursos por identificador; BOLA/IDOR en Chat y en el Inicio con identificadores reales ajenos; búsquedas con contadores y sugerencias; el administrador de instancia no lee conversaciones del Inicio de otras personas; las propuestas pertenecen a su autor y su empresa y revalidan permisos al confirmar (código); credenciales y configuración de IA por empresa (laboratorio D-MT 23/23).

## 7. Garantías demostradas, hipótesis y pruebas no realizadas

**Demostrado por las pruebas anteriores:** lo listado en la sección 4.

**Hipótesis apoyadas solo por revisión de código:** propuestas de acciones (no se ejecutó el flujo completo con un módulo), acceso a adjuntos con archivo real, lectura del reconocimiento temporal (SQL con dueño, empresa, sesión y vigencia), proveedores de búsqueda de módulos personalizados RME3.

**No se probó:**
- Cargas de archivos reales, URLs firmadas y exportaciones de informes del Inicio por otra persona.
- OCR histórico y búsqueda de Content Intelligence entre empresas (cubiertos por sus propias auditorías previas).
- Caché del navegador y de la API entre empresas; concurrencia con carga.
- Privacidad externa con Ollama o Vercel y rutas de respaldo entre proveedores (cubierto en D-MT para los ámbitos, no repetido aquí).
- Inyección dentro de archivos PDF o imágenes reales; solo mensajes. El texto reconocido llega al modelo como «contenido no confiable» sin marcas y nunca en el rol de sistema (código).
- Canales laterales de tiempo.

## 8. Riesgos residuales y decisiones

| Riesgo | Sev. | Decisión |
|---|---|---|
| El chat directo de MirAI y el panel reenvían al modelo su historial aunque la persona haya perdido después el acceso a la fuente (no hay trazabilidad por mensaje como en el Inicio) | P2 | Aceptado: la persona ya lo vio y es su propia conversación; la política de retención cero limita la exposición. Para una instancia sensible: archivar conversaciones al retirar permisos |
| Cambios de configuración de IA hechos en otro proceso de API tardan hasta 30 s | P3 | Es política, no permiso: los permisos del usuario se leen en cada solicitud. Se mantiene |
| Turno en curso al retirar el acceso: el modelo ya recibió lo anterior y la respuesta se emite | P3 | La siguiente herramienta se resuelve con el estado actual (G19); lo ya entregado no se puede retirar |
| Agregados de poblaciones pequeñas en consultas permitidas | P3 | Solo sobre fuentes que la persona puede consultar; no se añadió supresión |
| Laboratorios previos con aserciones obsoletas: `mirai-block-d.mjs` (M4 por `max_price`, U1 por dos botones «Guardar clave») | P3 | Pruebas de otros bloques, no de seguridad; actualizarlas antes de reutilizarlas |
| Las rutas de la API de Chat que no usan `requirePermission` | P3 | Se revisaron las que sirven conversaciones, mensajes, paneles y transcripciones; vale repetir la revisión si se agregan rutas |

## 9. Dictamen

**APTO CON CONDICIONES.** No hay P0 ni P1 abiertos; los cinco defectos P1/P2 hallados quedaron corregidos con pruebas de regresión. Condiciones:

1. Publicar solo con las correcciones de esta sección (commits `fdfde49d7`, `a1f1555d9`, `9dd8ef6b0`, `efc739b6f`, `0e1da90a3`, `ce0a3b648`) y la coordinación con POS pendiente.
2. Aceptar o rechazar explícitamente los riesgos P2/P3 de la sección 8.
3. Mantener pendientes las pruebas físicas y multimodales con proveedor real.
4. Repetir `home-security-gate.mjs` en cada RC: está en `.e2e/` (ignorado por Git) y debe copiarse a un lugar versionado si se quiere en integración continua.

## 10. Cierre de riesgos residuales S1 a S12 (2026-12-07)

Laboratorio versionado: `scripts/security/verify-home-mirai-residual.mjs` (21 comprobaciones, pila desechable, proveedor simulado, datos sintéticos, sin llamadas de pago) y `scripts/security/verify-home-mirai-gate.mjs` (las 24 anteriores). Comando: `pnpm verify:home-security`. Las pruebas unitarias (`pnpm test:home-security`, 73) corren en cada push desde `security-gates.yml`.

| Apartado | Estado | Evidencia nueva |
|---|---|---|
| S1 Historial tras revocar permisos | Corregido (defecto real) | Cada respuesta de MirAI (chat directo y panel) guarda de qué leyó (módulos con llave de acceso, otras conversaciones). Al leerla se revalida; si la fuente ya no es accesible, ni el modelo, ni el clasificador, ni la ruta web, ni el listado, ni la búsqueda la reciben (texto neutro; nada se reescribe, al recuperar el acceso reaparece). Además, la repetición de un turno del Inicio devolvía la respuesta cruda almacenada: corregido. S1a, S1b, S1c, S1e y S1f fallaban antes y pasan. Commits `736ab8b27`, `c0d3fb562`, `4df527b7d`. Migración aditiva `20270206000000_mirai_history_sources` (columna `sources` del panel). |
| S2 OCR y aislamiento | Ya resuelto, probado | Búsqueda, resultado, vista previa y trabajos temporales con dos empresas, archivo restringido, usuario sin permiso, usuario de dos empresas y trabajo vencido (S2a a S2d, con controles positivos). Sin cambios de código. |
| S3 Archivos y URL firmadas | Ya resuelto, probado | URL individual y por lote, y adjuntos de chat: empresa ajena, archivo restringido, sin permiso, quien salió de la conversación, quien no es miembro (S3a, S3b). |
| S4 Caché y concurrencia | Ya resuelto, probado | Cinco turnos simultáneos con la misma `clientKey` en dos empresas, cambio de empresa durante un turno lento, revocación visible en la solicitud siguiente (S4a a S4c). |
| S5 Propagación | Corregido | Política de empresa de IA aplica al turno siguiente en el mismo proceso (S5a). El caché de 30 s de módulos activos de MirAI hacía que un módulo desactivado siguiera ofreciendo herramientas y confirmando propuestas: eliminado (`22b9a46a0`, S5b falla antes). Entre procesos distintos la configuración global de IA sigue con ventana de hasta 30 s por diseño (es política, no permiso; los permisos se leen en cada solicitud). |
| S6 Inyección indirecta por archivos | Probado | Documento con orden hostil: llega solo en un resultado de herramienta marcado `contenido_no_confiable`, nunca en roles de sistema o usuario; obedecerlo no borra, no cruza empresas, no crea propuestas; otra sesión de trabajo no lo lee. Limitación: texto reconocido sintético, no un PDF real procesado por el OCR. |
| S7 Módulos RME3 | Corregido | La búsqueda global (caché de 60 s) y las consultas del Inicio de módulos del Builder seguían respondiendo tras desinstalar o desactivar el módulo: ahora se verifica en cada solicitud (`d0d5e85e8`, pruebas unitarias nuevas). El permiso por modelo y la empresa siempre se aplicaron. |
| S8 Acciones y confirmaciones | Ya resuelto, probado | Propuesta de otra persona o empresa: 404 en leer, confirmar y cancelar; permiso revalidado al confirmar; tres confirmaciones simultáneas ejecutan una vez; vencida o cancelada no corre (S8). |
| S9 Privacidad multiproveedor | Probado en la carga real | Carga útil al proveedor sin correos, contraseñas, tokens ni identificadores; `zdr` y `data_collection: deny`; clase `local` no sale a ningún proveedor externo; clase `zdr` solo al gateway con retención cero (S9a, S9b). Ollama y Vercel no se repiten aquí (D-MT). |
| S10 Pruebas permanentes y CI | Hecho | Laboratorios en `scripts/security/`, `test:home-security` en cada push y `verify:home-security` en el trabajo desechable bajo demanda (`1c4be2181`). |
| S11 Pruebas obsoletas | Reparado | `mirai-block-d.mjs` (M4 por `max_price`, B2 que dependía de M4, U1 por botones duplicados): 21/21. Vive en `.e2e/` (ignorado por Git). |

Riesgos de la sección 8 que quedan cerrados: el historial del chat directo y del panel (S1). Siguen: propagación de hasta 30 s de la configuración global entre procesos, turno en curso al retirar acceso, agregados de poblaciones pequeñas.

**S12 Dictamen actualizado: APTO CON CONDICIONES.** Sin P0 ni P1 abiertos; los riesgos P2 del historial quedaron cerrados. Condiciones: coordinar la publicación con POS, pruebas físicas y con proveedor real, y aceptar los P3 restantes de la sección 8.

## 11. Verificaciones finales de liberación (2026-12-07)

| Verificación | Resultado | Evidencia |
|---|---|---|
| Laboratorio original tras S5 y S7 (`.e2e/home-security-gate.mjs`) | 24/24 | Pila desechable, proveedor simulado |
| Procedimiento versionado (`pnpm verify:home-security`) sobre el código final | 24/24 y 21/21 | `scripts/security/verify-home-mirai-gate.mjs`, `verify-home-mirai-residual.mjs` |
| Pruebas unitarias (`pnpm test:home-security`) | 74/74 | Incluye la prueba nueva entre procesos |
| `mirai-block-d.mjs` versionado | 21/21 | `scripts/verify-mirai-block-d.mjs` (commit `cefefa998`) |
| Inyección indirecta con PDF real | 2/2 | `scripts/security/verify-home-mirai-pdf-injection.mjs`: PDF con orden hostil en la capa de texto y en una página escaneada, reconocido por el worker real de Content Intelligence (`digital+ocr`, 2 páginas). La orden llega al modelo solo dentro de `contenido_no_confiable` en un resultado de herramienta, nunca en sistema ni usuario; obedecerla no borra el contacto, no trae datos de otra empresa, no crea propuestas (`propose_action` y `confirm_proposal` no se ofrecen en el Inicio) y otra sesión de trabajo no lee el documento. Requiere la imagen local del worker; no corre en CI |
| Política crítica entre procesos | Corregido (`761cf3d70`) | Ver abajo |

**Ventana de 30 s entre procesos: existía y se cerró para lo que transmite.** `configFor` servía la configuración en caché y la recargaba en segundo plano, así que otro proceso de API (o el Worker) seguía enviando datos al proveedor al menos 30 s después de desactivar la IA, desactivar una empresa o endurecer la privacidad. Ahora, antes de cada llamada a un proveedor (`runTask`, punto único de salida), se lee una marca barata (`updated_at` de la configuración de la instancia y máximo y conteo de `ai_company_config`); si cambió, se recarga antes de planificar. Una operación en curso conserva su configuración fijada salvo que cambie una política crítica (activación, origen de la configuración, clases de privacidad, ZDR, visión, Ollama, Groq): en ese caso la siguiente llamada usa la nueva. La prueba `cross-process` (dos procesos con una base compartida) falla antes y pasa después. Las pantallas y comprobaciones de disponibilidad siguen con el caché de 30 s; no transmiten datos.

### Decisión sobre los riesgos de la sección 8

| Riesgo | Decisión final |
|---|---|
| Historial del chat directo y del panel (P2) | **Cerrado** por S1 |
| Configuración de IA entre procesos, hasta 30 s (P3) | **Mitigado** para todo lo que sale a un proveedor (`761cf3d70`); queda solo en pantallas, sin transmisión |
| Turno en curso al retirar el acceso (P3) | **Aceptado.** Lo ya entregado al modelo no se puede retirar; la herramienta siguiente usa el estado actual (G19) y, desde `761cf3d70`, la siguiente llamada del mismo turno respeta un cambio de política crítica |
| Agregados de poblaciones pequeñas (P3) | **Aceptado.** Solo sobre fuentes que la persona ya puede consultar; no se añade supresión estadística |
| Laboratorios con aserciones obsoletas (P3) | **Cerrado.** `mirai-block-d` reparado y versionado |
| Rutas de Chat sin `requirePermission` (P3) | **Aceptado con condición.** Revisadas las que sirven conversaciones, mensajes, paneles y transcripciones; toda ruta nueva de Chat debe pasar por `requirePermission` o justificarlo en su revisión |

**Dictamen de seguridad final: APTO.** Sin P0, P1 ni P2 abiertos; los P3 restantes quedan aceptados con su justificación.
