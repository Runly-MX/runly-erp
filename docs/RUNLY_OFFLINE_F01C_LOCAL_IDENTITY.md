# Runly Offline F01-C: identidad local, seguridad y base del runtime nativo

Fecha: 2026-12-05. Plan maestro: [RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md](RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md).
Entregas anteriores: [F01-A](RUNLY_OFFLINE_F01A_STABILIZATION.md), [F01-B](RUNLY_OFFLINE_F01B_MODULE_RECOVERY.md).

Esta entrega **no** habilita POS offline, Edge, folios nuevos, SQL remoto ni una distribución nativa. El prototipo
nativo es una compilación de diagnóstico (debug) que no se empaqueta ni se publica.

Nomenclatura aceptada: D2 es el arranque en frío y D16 los conflictos de escritura. Se conservan los ids de F00.

## 1. SHA

| Momento | SHA |
|---|---|
| Inicial | `387f1b74eb07de072b765976bce45377f81efbf9` |
| Contratos, aprovisionamiento, revisión de contacto, creación con clave | `dd94122ba` |
| Prototipo nativo ADR-04 | `f3685c817` |
| Rendimiento del lector local | `781d0b6b2` |
| Final | ver el commit de este documento |

Entre medio hay commits de otra sesión (Home: `cbe047229`, `fd877d8b7`). No se tocaron sus archivos.

## 2. Arquitectura

```mermaid
flowchart LR
  subgraph Instancia
    API[API Hono] --> SVC[offline-device-service]
    SVC --> DB[(offline_device<br/>instance_config: claves)]
  end
  subgraph Dispositivo["Dispositivo (prototipo Tauri)"]
    UI[UI empaquetada<br/>tauri.localhost] -- invoke acotado --> CMD[commands.rs<br/>verifica ventana y origen]
    CMD --> RT[runtime.rs<br/>decide, PIN, cola]
    RT --> V[vault.rs<br/>DPAPI por propósito]
    V --> FS[(archivos sellados)]
  end
  CMD -- HTTPS, sólo con conexión --> API
  JS[packages/local-identity<br/>contrato JS] -. vectores dorados .-> RT
```

Piezas:

- `packages/local-identity`: contrato único en JS. Formato de concesión firmada, política (`decide`), PIN,
  contrato de apps, matriz POS y declaración RME3.
- API: `offline-device-service.js` y `routes/offline-devices.js`, con las rutas `trust`, `list`, `provision`,
  `renew` y `revoke`, y los permisos `identity.devices.read|provision|revoke` declarados en el manifiesto de identity.
- `apps/local-runtime`: crate Tauri aislado con comandos acotados, bóveda DPAPI, verificación Ed25519, PIN y una
  cola sintética.
- `packages/offline`: el lector local ahora tiene caché, lectura por clave y un colador (comparador) único. A esto
  se suman la revisión de contacto gestionada por la base de datos y las creaciones con clave de idempotencia.

## 3. Modelo de confianza e identidades

| Identidad | Qué la prueba | Dónde vive | Para qué sirve | Nunca se usa para |
|---|---|---|---|---|
| Usuario en la nube | sesión Supabase (contraseña) | servidor | aprovisionar, renovar, sincronizar | autorizar offline |
| Dispositivo | par Ed25519 generado en el equipo | `device.key` sellado | prueba de posesión, vínculo de la concesión | identificar al operador |
| Concesión offline | firma Ed25519 de la instancia | `identity.json` sellado | qué app, empresa, usuarios y capacidades, hasta cuándo | prolongarse sola |
| Operador local | PIN derivado con pimienta del equipo | `identity.json` sellado | quién opera ahora | acceder a la nube |
| Autoridad administrativa local | capacidad `device.recover` en la concesión | concesión | exportar pendientes supervisados | crear operaciones |

Reglas:

- **Un JWT vencido nunca autoriza offline.** El dispositivo no guarda tokens de la nube; la sesión sólo existe
  durante el aprovisionamiento o la renovación.
- La clave pública de la instancia se fija en el primer aprovisionamiento, que hace un administrador autenticado
  (TOFU con administrador presente). Después sólo se amplía con un endoso firmado por una clave ya confiable;
  nunca se reemplaza por lo que diga el servidor.
- El `localStorage` no participa en ninguna decisión.

## 4. Contratos de aprovisionamiento

```mermaid
sequenceDiagram
  participant D as Dispositivo
  participant A as API
  D->>D: genera par Ed25519 (una vez) y provisionRequestId (persistido)
  D->>A: login administrador; GET /offline-devices/trust
  D->>A: POST /offline-devices/provision {requestId, appId, devicePublicKey, proof, users, validity}
  A->>A: identity.devices.provision + prueba de posesión + miembros vigentes
  A-->>D: {device, grant firmado, trust}
  D->>D: verifica la concesión con la clave fijada, sella y enrola PIN
  Note over D,A: respuesta perdida: mismo requestId, mismo dispositivo, nueva copia de la concesión
```

- Mensajes firmados por el dispositivo, de formato fijo:
  - `runly.offline-provision/v1|instancia|empresa|app|solicitud|clave`
  - `runly.offline-renew/v1|instancia|dispositivo|serie|hora`

  El dispositivo nunca firma contenido arbitrario.
- Concesión `runly.offline-grant/v1`. Campos:
  - `iss{instanceId,kid}`, `instanceId`, `companyId`, `appId`, `deviceId`, `deviceKey`;
  - `mode`, `serial` (monótona), `iat`, `nbf`, `exp`;
  - `readGraceMs`, `maxClockSkewMs`, `operatorValidityMs`;
  - `policyVersion`, `permissionsVersion`, `branchId`, `terminalId`;
  - `capabilities`, `users[{userId,name,capabilities}]`.
- Usuarios y capacidades se recalculan en cada renovación. Quien sale de la empresa o pierde el permiso
  desaparece de la concesión, y un bot nunca entra.
- Renovación: firma del dispositivo con no más de 5 min de diferencia de hora. La pide un usuario listado o un
  administrador. La serie se incrementa de forma atómica.
- Rotación de clave: `rotateKey()` genera una clave nueva endosada (`runly.offline-key-endorsement/v1`) por la
  vigente. Los dispositivos la aceptan en su siguiente renovación. Si la clave viene de
  `RUNLY_OFFLINE_SIGNING_KEY`, la rotación se rechaza (la administra el servidor).
- Reinstalación o reemplazo: si el dispositivo fue revocado, el siguiente aprovisionamiento usa una clave nueva y
  crea otro registro. La clave revocada nunca vuelve.
- Respaldo restaurado: si un dispositivo renueva con una serie anterior a la emitida, el servidor responde
  `staleSerial: true` y deja un aviso en el log.

## 5. Políticas de autorización

| Modo | Significado | Estado en F01-C |
|---|---|---|
| ONLINE_ONLY | requiere la instancia | por defecto en todo lo no declarado |
| OFFLINE_AUTHORIZED | concesión firmada con vencimiento | implementado (prototipo y contratos de apps) |
| LOCAL_PERMANENT | autoridad local explícita, sin nube | **diferido a Edge**; nunca es una concesión sin fin |

Las vigencias disponibles son 24h, 7d, 15d y 30d, con 30 días como tope del dispositivo. La vigencia del operador
nunca supera la del dispositivo. La gracia de lectura es de 3 días y la tolerancia de reloj de 10 minutos.

`decide()` (en JS y Rust, con los mismos vectores):

| Intención | Concesión vigente | Vencida (en gracia) | Vencida (sin gracia) | Revocada | Reloj atrasado |
|---|---|---|---|---|---|
| create | sí, con capacidad | no | no | no | no |
| read | sí | sí (`READ_GRACE`) | no | no | no |
| sync | siempre | siempre | siempre | siempre | siempre |
| recover | `device.recover` | `device.recover` | `device.recover` | `device.recover`* | `device.recover` |

\* En el prototipo, la revocación aplicada borra concesión y PIN. Los pendientes se recuperan
re-aprovisionando con un administrador; la cola se conserva.

Reloj: el dispositivo guarda el mayor instante visto (`highWater`).

- Si el reloj retrocede más allá de la tolerancia, se bloquea crear.
- Si avanza, la vigencia sólo se acorta.
- Al renovar, el piso de reloj se resincroniza con el `iat` firmado. Sin esto, un reloj que saltó hacia adelante
  dejaba el equipo bloqueado hasta que la hora real lo alcanzara (se encontró en el laboratorio nativo).

## 6. Credenciales locales

- PIN de 6 a 12 dígitos, sin todos los dígitos iguales.
- Verificador: PBKDF2-SHA256 con 210 000 iteraciones y sal por credencial, y luego HMAC con una pimienta de 32
  bytes sellada por DPAPI. Una copia del archivo de credenciales no se puede atacar por fuerza bruta en otro
  equipo sin la pimienta. El PIN nunca reutiliza el verificador de la contraseña de la nube.
- Límite de intentos: 5 libres; después, un bloqueo de 60 s que se duplica hasta 24 h.
  - El intento se cuenta y se persiste **antes** de verificar el PIN, así que matar el proceso no lo descuenta.
  - Los contadores viven en el mismo archivo sellado que la concesión: borrarlos borra la identidad del dispositivo.
- Cambio rápido de operador: `identity_logout` seguido de `identity_login`. La sesión de operador nunca sobrevive a
  un reinicio.
- Registro de accesos: `audit.log` como cadena HMAC con clave sellada (login, fallos, alta de PIN, notas,
  renovación, revocación, exportación). Es íntegro pero no confidencial: contiene ids de usuario y nombres de
  evento, nunca PIN ni datos.
- Sin biometría propia.

## 7. Almacenamiento protegido

| Clase | Archivo | Protección (Windows) |
|---|---|---|
| Material de clave | `device.key`, `pepper.key`, `audit.key` | DPAPI usuario + entropía por propósito |
| Credenciales, concesión, confianza, intentos | `identity.json` | DPAPI usuario + propósito |
| Datos descargados | `data.json` (sintético) | DPAPI usuario + propósito |
| Operaciones pendientes | `queue.json` | DPAPI usuario + propósito |
| Solicitud de aprovisionamiento en curso | `provision-request` | DPAPI usuario + propósito |
| Auditoría | `audit.log` | cadena HMAC (integridad) |

- Escritura atómica: archivo temporal y renombrado.
- Un archivo sellado copiado bajo otro nombre no abre, por la entropía de propósito (probado).
- En otras plataformas, `vault.rs` falla cerrado (`PROTECTED_STORAGE_UNAVAILABLE`). Nunca escribe en claro.
- **SQLite no está cifrado** en ninguna parte de Runly. El caché Tier 2.5 de Ledger sigue inactivo (F00 D1) y
  este prototipo no usa SQLite.

Evaluación por plataforma:

| Plataforma | Mecanismo | Estado |
|---|---|---|
| Windows | DPAPI (usuario) | implementado y probado en el binario real |
| Windows (mejora) | DPAPI-NG o claves CNG en TPM (no exportables) | propuesto para F01-D |
| Android | Android Keystore (clave AES no exportable, StrongBox si existe) + EncryptedFile | **no implementado**; falla cerrado |
| Tauri | `tauri-plugin-store` guarda JSON en claro; `stronghold` añade dependencias y una contraseña | descartados para secretos |

Modelo de amenazas:

| Amenaza | Resultado |
|---|---|
| Copia del directorio a otro equipo o a otro usuario de Windows | DPAPI no abre; la concesión además está atada a la clave del dispositivo (`WRONG_DEVICE`) |
| Manipulación de la concesión | firma inválida (`BAD_SIGNATURE`) |
| Restaurar una concesión vieja con el estado nuevo | `ROLLBACK` por la serie |
| Restaurar **todo** el estado viejo | no se detecta offline; vale hasta su `exp`, el servidor lo marca al reconectar (`staleSerial`) |
| Fuerza bruta del PIN en línea | bloqueo persistente que sobrevive reinicios |
| Fuerza bruta del PIN fuera de línea | requiere la pimienta sellada |
| Malware que corre como el mismo usuario de Windows | **puede** abrir DPAPI. No se protege; requiere TPM/CNG y separación de cuentas (F01-D) |
| Contenido remoto en la WebView | sin capacidad (ACL `local: true`) y con verificación de origen en cada comando |
| Dispositivo robado y desconectado | sigue operando hasta `exp` (máximo 30 días); la revocación no lo alcanza |

## 8. Revocación

- **La revocación no alcanza a un dispositivo totalmente desconectado.** Se aplica en la siguiente renovación.
  Mientras tanto, el límite es el `exp` de la concesión: elegir la vigencia es elegir la exposición máxima.
- Al aplicarse se borran la concesión, los PIN y los datos descargados. **Las operaciones pendientes nunca se
  borran**: siguen en `queue.json`, se pueden exportar y sobreviven al re-aprovisionamiento.
- Al vencer la concesión nunca se borra nada: crear se bloquea, leer sigue durante la gracia, sincronizar siempre
  está permitido y la recuperación supervisada exporta los pendientes.

## 9. ADR-04: runtime nativo

| Control | Implementación | Evidencia |
|---|---|---|
| Comandos acotados | 10 comandos de identidad y del recurso sintético; nada de SQL, shell, filesystem o secretos | `build.rs` (AppManifest), permisos TOML |
| Capacidad sólo local | `capabilities/local.json` con `local: true`, ventana `main` | lab: contenido remoto recibe `local_pending not allowed ... URL http://127.0.0.1` |
| Segunda verificación | cada comando exige ventana `main` y origen `tauri.localhost` | `commands.rs::guard` |
| Plugins genéricos | no existen en el binario | lab: `plugin:sql\|execute` y `plugin:shell\|execute` rechazados |
| CSP | `connect-src ipc: http://ipc.localhost`; todo el HTTP lo hace Rust | `tauri.conf.json` |
| HTTPS | obligatorio en release; `http://` sólo en debug | `Api::login` |
| Variables de laboratorio | `RUNLY_LR_DATA_DIR` y `RUNLY_LR_CLOCK_OFFSET_MS` sólo en `debug_assertions` | `lib.rs`, `commands.rs` |
| SQL remoto | sigue desactivado en el host nativo actual | sin cambios en `apps/desktop/src-tauri` |

Estado: el patrón está validado en un crate aislado. **No reemplaza** al host nativo actual, que carga un origen
remoto. Integrarlo en el host requiere la decisión de distribución de F01-D.

## 10. Prototipo de arranque en frío (binario real, datos sintéticos)

Se ejecutó `.e2e/f01c-native-lab.mjs` contra una pila desechable (Supabase, API y web propias). La instancia se
alcanza a través de un proxy TCP local, así que "instancia perdida" es una conexión rechazada de verdad. El
binario es `runly_local_runtime.exe` (debug), controlado por el puerto DevTools de WebView2.

Resultado: **22 de 22 pasos OK**, en tres corridas; la última dio `firstLaunchMs` 1865, `coldStartMs` 498 y `relaunchMs` 483.

| # | Paso | Resultado |
|---|---|---|
| 1 | aprovisionar (con rechazo de cajero y de administrador de otra empresa) | OK, serie 1, 2 operadores |
| 2 | persistencia protegida (sin concesión, PIN, usuarios ni datos en claro) | OK |
| 3 | cierre total (`taskkill /F /T`) | OK |
| 4 | pérdida de la instancia (proxy cerrado) | OK |
| 5 | arranque de la UI empaquetada | OK, unos 500 ms |
| 6 | autenticación local (PIN incorrecto y luego correcto) | OK |
| 7 | verificación de capacidades (cajero sin `recover`, capacidad no declarada) | OK |
| 8 | recurso local (catálogo y nota pendiente) | OK |
| 9 | cerrar y reabrir (pendiente conservado, sesión de operador no restaurada) | OK |
| 10 | reconectar (renovación con clave rotada y piso de reloj resincronizado) | OK, serie 2 |
| 11 | renovar o revocar (revocación aplicada al reconectar, pendientes conservados, re-aprovisionamiento) | OK |

Pasos adicionales: bloqueo de PIN que sobrevive un kill, reloj atrasado (`CLOCK_ROLLBACK`), reloj adelantado
8 días, renovación por un operador listado, respaldo completo restaurado, contenido remoto y cadena de
auditoría íntegra.

**D2 no se declara corregido** para el ERP ni para la caja. El prototipo demuestra el patrón; la web todavía
muestra "SIN CONEXION" al arrancar sin la instancia (sección 14).

## 11. Matriz Windows y Android

| Capacidad | Windows | Android |
|---|---|---|
| Compilación del prototipo | sí (debug, `cargo build`) | no intentada |
| Bóveda | DPAPI, probada | Keystore pendiente; falla cerrado |
| Ed25519, PBKDF2, HMAC (`ring`) | probados | `ring` compila en Android (ya lo usa el host); sin prueba |
| WebView y ACL local | WebView2, probada | Android WebView; sin prueba |
| Cierre abrupto y arranque en frío | probados | sin prueba |
| Tiendas y servicios en segundo plano | n/a | sin evaluar |

## 12. Contrato de apps

`defineRunlyApp` exige `appId`, `runtimeVersion`, `schemaVersion`, `runtimes` y capacidades con espacio de nombres
y modo. Fija el aprovisionamiento por administrador, la autenticación nube + PIN, una bóveda por app, la
sincronización `runly-sync` y las actualizaciones gestionadas por el host.

| App | Runtimes | Offline autorizado | Sólo en línea |
|---|---|---|---|
| POS | tauri-windows, tauri-android | `pos.catalog.read`, `pos.sale.create`, `device.recover` | todo lo no declarado (sección 18) |
| Inventario | tauri-android, tauri-windows | `inventory.items.read`, `inventory.count.create` | todo lo no declarado |
| Asistencia | web, tauri-android | `attendance.punch.create` | todo lo no declarado |
| Ledger | tauri-windows | `ledger.accounts.read` | `ledger.transactions.create` |

El Launcher sigue siendo opcional (sólo enumera apps) y no hay distribución. `pos.sale.create` está declarada pero
**no implementada**: no hay ventas offline en F01-C.

## 13. Versionado (§14)

- `updatedAt` no es una versión confiable:
  - no cambia si se escribe por SQL directo sin tocarlo;
  - no cambia al modificar tablas hijas (canales, direcciones, personas);
  - colisiona con dos escrituras en el mismo milisegundo.
- Corrección acotada a contactos, el único recurso con escritura offline:
  - `contact.row_version` lo mueven triggers de la base (`BEFORE UPDATE` en contacto; `AFTER` en hijos, que tocan
    al padre);
  - la versión enviada es `r:N`;
  - las bases ISO heredadas se siguen comparando por `updatedAt`.
  - Probado en PostgreSQL real con escritura SQL directa, escritura en hijos y escrituras en el mismo milisegundo.
- Riesgo residual: departamentos y puestos de RH siguen versionados por `updatedAt`. Por eso no tienen escritura
  offline (sección 15).

## 14. Creaciones de resultado desconocido (§16)

- Las creaciones declaradas sin `connections` envían `X-Runly-Idempotency-Key`. El servidor las aplica bajo el
  mismo candado consultivo y el mismo `sync_mutation_log` que `/sync/push`.
- Si la respuesta se pierde, la operación queda en cola con **la misma clave**, origen `unconfirmed-online` y la
  etiqueta "Sin confirmar". Al reenviarla por push se repite la respuesta o se aplica una sola vez. Es exacto, sin
  heurísticas, y nunca borra la intención original.
- Las creaciones con `connections` siguen sin clave garantizada y responden `OUTCOME_UNKNOWN`; nunca se reintentan.

## 15. Recuperación de módulos (§17) y RME3 (§18)

| Candidato | Decisión | Motivo |
|---|---|---|
| Activar/desactivar contacto offline | **no se recupera** | publica `contacts.contact.deactivated` (disparador de automatizaciones) y efectos de actividad que la reproducción no replica |
| Escritura de departamentos y puestos de RH | **no se recupera** | versión por `updatedAt` (sección 13); sin revisión gestionada por la base |
| Lector local | **mejorado** | caché por pestaña, detalle por clave y colador único (sección 16) |

RME3 preliminar:

- `validateOfflineDeclaration` revisa la forma de la declaración.
- `effectiveOfflineResource` devuelve `null` salvo que exista una aprobación coincidente. **Declarar no concede
  nada.**
- Flotilla sigue en línea.

## 16. Mediciones del lector local (§15, Chromium real)

`packages/offline/bench/run-reader-bench.mjs`, contactos sintéticos con canales, personas y direcciones. "Bloqueo"
es el mayor hueco de un temporizador de 0 ms mientras corre la petición.

| Registros | Escritura (pull) | Volumen | Lista antes / después | Búsqueda antes / después | Detalle antes / después | Bloqueo máximo antes / después (repetida) |
|---|---|---|---|---|---|---|
| 3 000 | 0,2 s | 6 MB | 74 / 1 ms* | 43 / 4 ms | 36 / 2 ms | 17 / 4 ms |
| 10 000 | 0,5 s | 19 MB | 182 / 1 ms* | 122 / 14 ms | 126 / 7 ms | 43 / 21 ms |
| 30 000 | 1,4 s | 56 MB | 408 / 4 ms* | 404 / 48 ms | 335 / 5 ms | 106 / 48 ms |
| 50 000 | 2,2 s | 94 MB | 679 / 6 ms* | 561 / 61 ms | 537 / 1 ms | 154 / 61 ms |

\* La primera lectura de cada copia no cambia (unos 630 ms a 50 000) porque lee todo IndexedDB. Las siguientes salen
del caché, que se invalida con cualquier escritura de Dexie en esta pestaña o en otra (`storagemutated` por
BroadcastChannel), y nunca guarda una lectura durante la cual llegó una escritura.

Costo: el caché retiene la copia (unos 49 MB de heap a 50 000).

Recomendación para más de 30 000 registros o varios recursos grandes: índices de búsqueda persistidos o el SQLite
del runtime local (F01-D). No se justifica con los volúmenes actuales de contactos.

## 17. Escenarios pendientes (§19, laboratorio propio en navegador)

`.e2e/f01c-browser-lab.mjs` con una pila desechable y un perfil persistente de Chromium: **6 de 6 OK**.

| Escenario | Resultado |
|---|---|
| LAN sin internet (sólo responden los orígenes de la instancia) | login, shell y pull completo (3 000 en 7,6 s); el único host externo intentado fue `fonts.googleapis.com` |
| Dos pestañas reales | una edición offline en la pestaña B aparece en la búsqueda local en caliente de la pestaña A |
| Resolución móvil 390x844 | búsqueda offline correcta; sin desbordamiento horizontal |
| Cierre total del proceso del navegador | cola y copia local intactas tras relanzar |
| Arranque en frío web sin instancia | "SIN CONEXION ... La API no responde" (D2 sigue abierto en la web) |
| Reconexión tras relanzar | la edición llega al servidor exactamente una vez |
| Memoria | heap de 46 MB tras el pull y 30 MB tras búsquedas offline; 2 MB de almacenamiento con 3 000 contactos |

## 18. Matriz de capacidades POS (§20)

`POS_CAPABILITY_MATRIX` (`packages/local-identity/src/pos-capabilities.js`) es preparación: dice en qué modo podrá
correr cada capacidad y qué condiciones locales tendrá que exigir el runtime de POS a partir de F02.

| Capacidad | Modo | Condiciones futuras |
|---|---|---|
| `pos.terminal.use` | OFFLINE_AUTHORIZED | terminal aprovisionada, sucursal en la concesión |
| `pos.session.open` / `pos.session.close` | OFFLINE_AUTHORIZED | PIN de operador; fondo inicial; cierre sellado y conciliado al sincronizar |
| `pos.catalog.read` | OFFLINE_AUTHORIZED | gracia de lectura tras vencer |
| `pos.sale.create` | OFFLINE_AUTHORIZED | sesión abierta, serie de folios por terminal (ADR-05), identidad comercial permanente |
| `pos.discount.apply` | OFFLINE_AUTHORIZED | límite por operador; PIN de supervisor por encima |
| `pos.return.create` | OFFLINE_AUTHORIZED | sólo ventas del diario local, PIN de supervisor, límite de monto |
| `pos.return.foreign` | ONLINE_ONLY | una venta de otra terminal necesita el registro central |
| `pos.history.read` | OFFLINE_AUTHORIZED | sólo el diario local, retención limitada |
| `pos.print` | OFFLINE_AUTHORIZED | reimpresión auditada |
| `pos.cash.movement` | OFFLINE_AUTHORIZED | PIN de supervisor, límite de monto |
| `pos.reconcile` | ONLINE_ONLY | autoridad central |
| `pos.price.override` | ONLINE_ONLY | no se delega offline en v1 |
| `device.recover` | OFFLINE_AUTHORIZED | supervisor; sólo exportar pendientes |

LOCAL_PERMANENT no aparece: queda para Edge.

F01-C no ejecuta ninguna operación comercial.

## 19. Pruebas adversariales (§21)

Niveles: U = unitaria JS, R = Rust (vectores dorados y estado local), P = integración con PostgreSQL real,
N = binario nativo, B = navegador real.

| # | Escenario | Nivel | Resultado |
|---|---|---|---|
| 1 | concesión válida | U R N | OK |
| 2 | vencida | U R N | crear `EXPIRED`, leer `READ_GRACE`, sincronizar permitido |
| 3 | firma inválida | U R | `BAD_SIGNATURE` |
| 4 | manipulada (contenido o archivo) | U R | `BAD_SIGNATURE`; un archivo sellado bajo otro nombre no abre |
| 5 | otro dispositivo | U R | `WRONG_DEVICE` |
| 6 | otra empresa | U R P N | `WRONG_COMPANY`; administrador ajeno rechazado |
| 7 | otra instancia | U R N | `WRONG_INSTANCE`; aprovisionar contra otra instancia fijada se rechaza |
| 8 | otra app | U R | `WRONG_APP` |
| 9 | capacidad denegada | U R N | `CAPABILITY_DENIED` |
| 10 | PIN incorrecto | R N | `BAD_PIN` |
| 11 | límite de intentos | R N | `LOCKED` |
| 12 | reinicio durante el bloqueo | N | sigue `LOCKED` tras el kill |
| 13 | copia a otro dispositivo | R | `WRONG_DEVICE`; **no probado entre dos usuarios de Windows** (DPAPI lo impide por diseño) |
| 14 | concesión vieja restaurada | R N | `ROLLBACK`; con todo el estado restaurado, `staleSerial` al reconectar |
| 15 | reloj manipulado | U R N | atrasado `CLOCK_ROLLBACK`; adelantado acorta la vigencia; se resincroniza al renovar |
| 16 | revocación al reconectar | P N | aplicada; pendientes conservados |
| 17 | rotación de clave | P R N | aceptada sólo con endoso de una clave confiable |
| 18 | respuesta de aprovisionamiento perdida | P | mismo requestId, mismo dispositivo; otra clave da `REQUEST_REUSED`. El nativo persiste el requestId, pero no se simuló la pérdida en el binario |
| 19 | cierre abrupto | N | `taskkill /F /T` sin pérdida |
| 20 | arranque offline | N B | nativo OK; web D2 abierto |
| 21 | comando nativo desde contenido remoto | N | rechazado por la ACL |
| 22 | aislamiento de usuarios | N P | capacidades por operador; cambio de operador; usuarios recalculados al renovar |
| 23 | aislamiento de empresas | U P N B | ver 6; el lector nunca sirve la copia de otra empresa (caché incluido) |
| 24 | pendientes conservados tras vencer | N | conservados y exportables |
| 25 | recuperación autorizada | N | supervisor exporta; cajero rechazado |

## 20. Regresiones (§22)

| Suite | Resultado |
|---|---|
| `packages/local-identity` | 14/14 |
| Rust (`cargo test`: vectores y estado local) | 6/6 (13 concesiones y 14 decisiones iguales a JS) |
| `packages/offline` | 139/139 |
| `packages/sdk` | 99/99 |
| `packages/ui` | 201/201 |
| API sync, contactos, permisos, auth, aislamiento entre tenants | 57 + 13 + 4 + 42 |
| Calendario y asistencia (kiosco) | 123 + 21 |
| Host nativo de escritorio, kiosco de inventario y foto de asistencia | incluidos en las 42 |
| Manifiestos oficiales | 14/14 |
| PostgreSQL real (`scripts/test-sync-postgres.mjs`) | 25/25 |
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 217/217 (sin cambios en folios, pagos, existencias ni devoluciones) |
| `infra/docker/__tests__/deps-manifests.test.mjs` | 3 fallas **previas y ajenas**: su expresión regular no reconoce el `FROM` fijado por digest (cambio de otra sesión). Con la expresión corregida en una copia temporal pasa 3/3; no se editó su prueba |

## 21. Limitaciones, bloqueos y riesgos residuales

- La base de desarrollo necesita `pnpm db:migrate` (dos migraciones nuevas) antes de reiniciar la API de
  desarrollo. No se aplicó porque no se tocan bases reales.
- La clave de firma se genera y guarda en `instance_config` cuando no existe `RUNLY_OFFLINE_SIGNING_KEY`. Quien
  lea esa tabla puede emitir concesiones. En producción conviene la variable de entorno o un KMS.
- El primer aprovisionamiento confía en el servidor alcanzado (TOFU con administrador).
- Malware con la misma cuenta de Windows abre DPAPI. Restaurar todo el estado no se detecta offline.
- Android no está implementado ni probado.
- Un dispositivo robado y desconectado opera hasta `exp`.
- La auditoría local es íntegra pero no confidencial.
- D2 web sigue abierto. RH y activar/desactivar contactos siguen en línea.

## 22. Archivos

- Nuevos:
  - `packages/local-identity/**`
  - `apps/api/src/services/offline-device-service.js`
  - `apps/api/src/routes/offline-devices.js`
  - `apps/api/src/services/__tests__/offline-device-postgres.test.js`
  - `apps/api/src/services/__tests__/sync-conflict.test.js`
  - `prisma/migrations/20270126000000_offline_device_identity`
  - `prisma/migrations/20270126000100_contact_row_version`
  - `apps/local-runtime/**`
  - `packages/offline/bench/**`
  - este documento
- Modificados:
  - `prisma/schema.prisma`
  - `apps/api/src/index.js` (montaje)
  - `apps/api/src/permission-catalog.js`
  - `apps/api/src/manifests/official/core-modules.js`
  - `apps/api/src/services/sync-conflict.js`
  - `apps/api/src/services/sync-push-service.js`
  - `apps/api/src/routes/contacts-routes.js`
  - `packages/sdk/src/index.js`
  - `packages/offline/src/{offline-transport,mutation-queue,offline-capabilities,index,local-reader}.js`
  - `packages/ui/src/components/PendingMutationsPanel.jsx`
  - `infra/docker/{api,worker}.Dockerfile`
  - `scripts/test-sync-postgres.mjs`
  - el plan maestro (sección 23)
- Laboratorios propios, ignorados por git: `.e2e/f01c-native-lab.mjs` y `.e2e/f01c-browser-lab.mjs`.

## 23. Propuesta detallada de F01-D

1. **Host nativo con UI empaquetada (D2 real)**:
   - el shell del ERP se sirve desde `tauri.localhost` con la ACL local de este prototipo;
   - el origen remoto queda sólo para la API;
   - se mide el arranque en frío con la pila desechable y el laboratorio nativo reutilizado.
2. **Bóveda reforzada**:
   - claves CNG/TPM no exportables en Windows;
   - Android Keystore + EncryptedFile, con la misma interfaz `seal/open` y la misma suite de vectores;
   - primer build Android de diagnóstico.
3. **Persistencia local estructurada**:
   - SQLite del runtime con comandos por recurso (nunca SQL genérico);
   - cifrado de página (SQLCipher o cifrado de campo con clave sellada), o declarar explícitamente que no se cifra.
4. **Identidad en la UI de administración**: alta, listado, revocación y rotación de dispositivos en
   `runly.identity` (permisos `identity.devices.*` ya existen); gestión de PIN por operador.
5. **Clave de firma**: `RUNLY_OFFLINE_SIGNING_KEY` obligatoria en producción o KMS, y procedimiento de rotación.
6. **Primer recurso real offline en el runtime**: catálogo de POS de sólo lectura (`pos.catalog.read`), sin ventas.
7. **Revisión gestionada por la base para los catálogos de RH**, como requisito para su escritura offline.
8. **Pruebas**: el laboratorio nativo como suite reproducible (pila desechable, proxy, CDP) y la matriz 1–25 en el
   binario empaquetado.

## 24. Dictámenes (§25)

| Área | Dictamen | Fundamento |
|---|---|---|
| Identidad local | APTO CON CONDICIONES | contratos JS y Rust equivalentes por vectores; falta la UI de administración |
| Aprovisionamiento | APTO CON CONDICIONES | probado en PostgreSQL y en el binario; clave de firma por variable de entorno en producción |
| Autenticación offline | APTO CON CONDICIONES | PIN con derivación, pimienta y bloqueo persistente; sólo en el prototipo |
| Autorización offline | APTO | `decide()` idéntico en JS y Rust; las 4 intenciones probadas en el binario |
| Almacenamiento protegido | APTO CON CONDICIONES | DPAPI probado; el mismo usuario de Windows no queda protegido; sin TPM |
| Revocación | APTO CON CONDICIONES | se aplica al reconectar; limitada por `exp` cuando no hay conexión (documentado) |
| Seguridad del runtime nativo | APTO CON CONDICIONES | ACL local, comandos acotados y origen verificado; falta integrarlo en el host real |
| Arranque en frío | APTO CON CONDICIONES | demostrado en el prototipo (11 de 11); D2 sigue abierto en ERP y POS |
| Windows | APTO CON CONDICIONES | compilación debug y pruebas reales; sin paquete firmado |
| Android | NO APTO | sin implementación ni pruebas |
| Compatibilidad POS | APTO CON CONDICIONES | contrato de app y matriz listos; sin operaciones comerciales |
| Contratos RME3 | APTO CON CONDICIONES | declarar no concede; sin consumidores todavía |
| Recuperación de módulos | APTO CON CONDICIONES | lector 10 a 100 veces más rápido en lecturas repetidas; RH y activar/desactivar diferidos con motivo |
| Inicio de F01-D | APTO CON CONDICIONES | con las condiciones de la sección 21 (migración de la base de desarrollo, clave de firma) |
