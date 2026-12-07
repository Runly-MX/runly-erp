# Runly POS F02-F: candidata Windows, integración y preparación para producción

Fecha: 2026-12-07. SHA inicial: `a279b8342`. SHA final: el commit que contiene este informe (`git log -1 -- docs/RUNLY_POS_F02F_WINDOWS_RELEASE_CANDIDATE.md`).

Commits propios de la fase:

| Commit | Contenido |
|---|---|
| `94e67fa89` | Pruebas estáticas del instalador desactualizadas (`notes-storage-gate`, `api-entrypoint`) |
| `3abf28e4a` | Guardia de compatibilidad app/esquema (503 `SCHEMA_INCOMPATIBLE`, `GET /pos-compat`, aviso en el ERP) |
| `b7d37b56c` | Aplicación Runly POS: asistente de vinculación, diagnóstico, cliente HTTP único, variante de laboratorio, NSIS, `build-pos.mjs` |
| `74a1ecb82` | Laboratorio HTTPS release |
| `d10458615` | Aislamiento de los pases release de los laboratorios |
| `3794c0d89` | Laboratorio de instalación, actualización y desinstalación |
| `c58aa7374` | Verificación de migraciones centrales (instalación limpia, actualización con datos, interrupción) |
| `3e156abd8` | Parches de seguridad dirigidos del `Cargo.lock` |
| `78fa0f645` | Escaneo de datos en reposo |
| `85d50e416` | Ventana maximizada y tamaño mínimo compatible con escalado |
| `8446fee1c` | Matriz de UX, instancia desactualizada, evidencia de F8 en till-lab |
| (este) | Verificación de compatibilidad en el ERP, fixture de login, documentos |

Entre ellos hay commits ajenos de MirAI y Home (`4b90c78c0`, `8f0448c85`, `19217b8d4`, `d306709fd`, `16fa5f7d7`, `b9a05dc40`, `43b05bace`) que no forman parte de la fase y no se tocaron.

Restricciones respetadas:

- Sin push, PR, despliegue ni publicación de paquetes, imágenes o instaladores.
- No se tocaron VPS, dominios, DNS, bases reales, la base compartida ni staging. Las migraciones solo corrieron en stacks desechables propios.
- No se instaló ningún certificado en el equipo. La CA de laboratorio vive en una carpeta por corrida y solo la lee la variante de laboratorio.
- No se relajó TLS, DPAPI, el sellado ni fsync. No se desactivaron controles financieros.
- La venta offline **no** se habilitó en producción. No se implementó Edge, Device Hub, Android completo ni Commerce Pro.
- No se borró, renombró ni sobrescribió la carpeta ajena `mx.runly.local-runtime.f02c-lab`.
- Datos sintéticos y claves sintéticas en todos los laboratorios.

Categorías de evidencia: **unidad**, **integración**, **PG real**, **navegador**, **binario debug**, **binario release** (variante de laboratorio `release-lab` o producto `release`), **hardware**, **parcial**, **pendiente**, **bloqueado**.

## 1. Dictámenes

### Por área

| Área | Dictamen | Fundamento |
|---|---|---|
| Aislamiento de laboratorios (§5) | APTO | Los pases release corren en una carpeta propia marcada `.runly-lab-owner` por corrida. Ya no usan `%LOCALAPPDATA%` ni `LAB_SKIP_RELEASE` (sección 3) |
| Migraciones centrales (P0) | APTO | Instalación limpia de 324 migraciones; actualización desde `commerce-pilot-candidate` con datos intactos; interrupción y recuperación; catálogo igual al de una instalación limpia (sección 4) |
| Migraciones locales | APTO | v1-v8 transaccionales con instantánea previa; las pendientes sobreviven (Rust). Actualización real rc.1→rc.2 con caja abierta (sección 8) |
| Compatibilidad app/esquema | APTO | 503 `SCHEMA_INCOMPATIBLE` con la migración faltante, otros módulos intactos, aviso en el ERP, recuperación sin reinicio, la caja conserva sus pendientes (sección 5) |
| Instalador heredado (P0) | APTO | `notes-storage-gate` y `api-entrypoint` eran pruebas desactualizadas; el código ya tenía el orden correcto. Suite 118/118 (sección 6) |
| Aplicación Runly POS Windows | APTO CON CONDICIONES | Producto y laboratorio separados en compilación, identificador y UI. Falta icono propio y firma (sección 7) |
| Instalación, actualización y desinstalación | APTO CON CONDICIONES | NSIS por usuario; la actualización conserva todo; la desinstalación nunca borra datos. Hallazgo con cierre forzado (sección 8) |
| Firma y cadena de suministro | NO APTO para distribución / APTO para piloto controlado | Artefactos con SHA-256 y sin firma. Avisos OSV corregidos en la ruta TLS; quedan avisos documentados (sección 9) |
| HTTPS release (P0) | APTO CON CONDICIONES | Opción 3 completa sobre el binario release de laboratorio. El binario de producto rechaza la CA de laboratorio. Falta un certificado público real (sección 10) |
| Claves de firma y autoridad de recuperación (P0) | APTO CON CONDICIONES para piloto / NO APTO para producción | Rotación por endoso operativa. Falta la retirada explícita de una clave comprometida y una clave de recuperación separada (sección 11) |
| Protección del almacenamiento | APTO | Sin PIN, contraseña ni token en reposo. Catálogo y serie de folios en claro por diseño (sección 12) |
| DPAPI entre cuentas | BLOQUEADO | Requiere crear una cuenta de Windows: no autorizado en el equipo principal. Procedimiento listo (sección 12) |
| Restauración y clonado | PARCIAL | Respaldo y restauración en la misma cuenta probados en fases previas; el clonado a otra cuenta depende de DPAPI entre cuentas (sección 13) |
| Recuperación y conciliación | APTO | Revocación sobre HTTPS; recuperación supervisada y repetición idempotente; permisos por API, PG y navegador (sección 14) |
| Aprovisionamiento | APTO | Asistente en la propia caja, sin scripts ni identificadores; bloqueo de ventas hasta tener lo indispensable (sección 15) |
| UX | APTO CON CONDICIONES | Sin desbordamiento en 48 combinaciones emuladas. Falta revisión con escalado real de Windows, táctil y escáner físico (sección 16) |
| Configuración administrativa | PARCIAL | Todos los controles nuevos (asistente, diagnóstico) están conectados. Las pantallas de administración POS del ERP no se re-auditaron control por control (sección 17) |
| Impresión | APTO CON CONDICIONES | receipt-lab 21/21 con pase release; sin impresora física (sección 18) |
| Diagnóstico | APTO | Informe por lista blanca; prueba de fugas sin hallazgos (sección 19) |
| Rendimiento | APTO | p95 de la venta por UI 82-157 ms y confirmación IPC p95 6 ms en release. La regresión de F02-E no se reproduce (sección 20) |
| Laboratorio integral (§24) | PARCIAL | Los 30 pasos están cubiertos por cinco laboratorios y dos verificaciones ERP, no en una sola corrida (sección 21) |
| Operación prolongada y 30 días | PARCIAL | Mes simulado heredado de F02-E/E2; sin días naturales; protocolo de piloto listo (sección 22) |
| Volumen y concurrencia | APTO CON CONDICIONES | Heredado (10 000 ventas, dos cajas simultáneas); sin nueva corrida de volumen en esta fase (sección 23) |
| Regresiones ERP | APTO | Sección 24 |

### Globales

| Dictamen | Resultado | Condición principal |
|---|---|---|
| Candidata de laboratorio | **APTO** | |
| Staging | **APTO CON CONDICIONES** | Autorización del dueño, respaldo previo y el procedimiento de la sección 26 |
| Piloto controlado | **APTO CON CONDICIONES** | Sección 29: certificado público válido, instancia actualizada, revisión manual de escalado, impresora si se usa, autorización |
| Producción | **NO APTO** | Firma Authenticode, retirada de claves comprometidas, clave de recuperación separada, SQLite parcheado, días naturales de piloto |
| Distribución pública | **NO APTO** | Además de lo anterior: actualizador firmado, icono y marca finales |
| Inicio de F03 | **APTO CON CONDICIONES** | Solo con autorización explícita y tras cerrar las condiciones del piloto. F03 no se inició |

## 2. Matriz de evidencia acumulada F00-F02-F

| Capacidad | Evidencia más fuerte | Estado |
|---|---|---|
| Identidad del dispositivo, grant, PIN, DPAPI misma cuenta | Rust, binario debug y release, HTTPS | Probado |
| DPAPI entre cuentas | Script listo | Bloqueado |
| Almacén sellado, migraciones v1-v8, disco lleno, bloqueo | Rust | Probado |
| Catálogo local y proyección | PG real, binario release sobre HTTPS | Probado |
| Carrito, cupos, folios del dispositivo | PG real, binario release | Probado |
| Cobro en efectivo, caja, arqueo y corte | Binario release (till-lab 30/30) | Probado |
| Comprobantes e impresión | Binario release (receipt-lab 21/21) | Probado sin hardware |
| Impresora física | | Pendiente (hardware) |
| Sincronización comercial, acuses, conciliación | PG real, binario release sobre HTTPS | Probado |
| Devoluciones offline, dos cajas | Binario release (refund-lab 21/21), ERP | Probado |
| Revocación y recuperación supervisada | Binario release sobre HTTPS, PG, navegador | Probado |
| HTTPS release con certificado de laboratorio | Binario release de laboratorio | Probado |
| HTTPS con certificado público real | | Pendiente (requiere dominio y certificado del piloto) |
| Instalación, actualización, desinstalación | Instaladores NSIS reales (install-lab 8/8) | Probado |
| Firma Authenticode | | Pendiente |
| Migraciones centrales y compatibilidad | Supabase desechable, navegador | Probado |
| Escalado de Windows real, táctil, HID físico | Emulación CDP | Parcial |
| Android, Edge | | Fuera de alcance |

No se suman pruebas: cada fila cita su evidencia más fuerte.

## 3. Aislamiento de laboratorios (§5)

- La carpeta ajena `%LOCALAPPDATA%\mx.runly.local-runtime.f02c-lab` sigue intacta.
- **Causa del choque:** las versiones release antiguas ignoraban `RUNLY_LR_DATA_DIR` y escribían bajo un identificador compartido.
- **Cambio:** la variante `--features lab` acepta una carpeta de datos solo si su carpeta padre tiene el marcador `.runly-lab-owner`. `scripts/lab-release.mjs` crea una carpeta por corrida (pid más un sufijo aleatorio), la marca y la borra; la carpeta vacía que Tauri crea con el identificador se quita solo si la creó la corrida.
- **Reejecuciones con pase release, sin `LAB_SKIP_RELEASE`:** till-lab 30/30, receipt-lab 21/21, refund-lab 21/21.
- **Hallazgo abierto:** en una de tres corridas del pase release de till-lab, el cuadro de cobro no apareció en 8 s tras F8. No se reprodujo en las otras dos. El laboratorio ahora guarda captura y estado de la pantalla si vuelve a pasar. No hay evidencia de pérdida de datos: es un tiempo de espera de la interfaz.

## 4. Migraciones centrales (`scripts/verify-pos-migrations-upgrade.mjs`)

Dos stacks Supabase desechables, uno tras otro (9/9):

| Paso | Resultado |
|---|---|
| M1 | Instalación limpia: 324 migraciones, ninguna fallida, esquema POS offline completo |
| M2 | Cadena de `commerce-pilot-candidate` (237 migraciones) |
| M3 | Con datos POS escritos en el esquema anterior, la compatibilidad reporta las 6 migraciones POS faltantes |
| M4 | Una migración que falla a mitad detiene la cadena y bloquea el siguiente `deploy` (P3009) |
| M5 | Recuperación del procedimiento: revertir lo parcial, `migrate resolve --rolled-back`, `deploy`: 324 aplicadas |
| M6 | Órdenes, identificadores, sesiones e importe pagado intactos |
| M7 | Esquema POS completo |
| M8 | Catálogo actualizado igual al de una instalación limpia (tablas, columnas, valores por defecto, índices, restricciones, políticas, funciones) |
| M9 | Misma deriva de Prisma (1052 elementos de SQL no modelado) en ambos casos: ninguna propia de la actualización |

Hallazgos:

1. **Prisma no revierte una migración PostgreSQL fallida.** Lo que se ejecutó antes del error queda aplicado. El procedimiento exige revisarlo o restaurar el respaldo antes de `migrate resolve`.
2. **Fin de línea.** Con `core.autocrlf`, 20 migraciones quedan con CRLF en una copia Windows y las funciones SQL guardarían retornos de carro distintos. Las imágenes se construyen desde LF; nunca migrar desde una copia Windows. El verificador toma las migraciones con `git archive`.
3. Disco lleno durante una migración central: no probado (pendiente). El almacén local sí tiene prueba de disco lleno (Rust).

Migraciones locales: pruebas Rust de v4 con carritos, v5/v6→v7 con operaciones entregables y v7→v8 con ventas. Rechazo de `SCHEMA_TOO_NEW`, `MIGRATION_TAMPERED` y `MIGRATION_FAILED`. El laboratorio de instalación actualiza con caja abierta y ventas pendientes.

## 5. Compatibilidad app/esquema

- **API:** `apps/api/src/lib/pos-offline-compat.js`. Un objeto centinela por migración POS offline. Un esquema completo queda en caché; uno incompleto se revisa cada 30 s. Rutas `/pos/*` y `/offline-devices/*` responden 503 `SCHEMA_INCOMPATIBLE` con `missing`. `GET /pos-compat` devuelve versión de compatibilidad y protocolos aceptados. Sin respaldo inseguro: nada se aplica, repara ni oculta.
- **ERP:** Dispositivos muestra "La instancia necesita actualizarse" con las migraciones pendientes.
- **Caja:** ante un 503 conserva sus pendientes, muestra el motivo y pausa el envío comercial 5 minutos (H10b).
- **Verificación ERP** (`scripts/verify-pos-compat-erp.mjs`, stack completo con navegador): 6/6 (C1-C6)..

## 6. Instalador heredado (P0)

- `notes-storage-gate`: el código de `setup-local`/`setup-external` ya aplicaba la compuerta antes de migrar, sembrar y preparar Studio. La prueba buscaba una forma antigua de los comandos. Ahora reconoce las formas actuales y exige que todas vayan después de la compuerta (el diagnóstico de solo lectura de Studio queda permitido antes).
- `api-entrypoint`: la prueba esperaba la secuencia anterior a la imagen que lanza la API con Node. No era un problema de rutas de Windows.
- Suite instalador + entrypoint: 118/118.

## 7. Aplicación Runly POS Windows

| Aspecto | Producto | Laboratorio |
|---|---|---|
| Nombre / identificador | Runly POS / `mx.runly.pos` | Runly POS LAB / `mx.runly.pos.lab` |
| Compilación | release, sin `lab` | release `--features lab` |
| `RUNLY_LR_DATA_DIR` | Ignorada (no está en el binario) | Solo con marcador de propiedad |
| CA adicional | Imposible | Una raíz de laboratorio, verificación intacta |
| UI | Sin sección de desarrollo ni textos de laboratorio | Completa |
| Comandos simulados | Rechazados (`PREPARATION_ONLY` en `runly.pos`) | Rechazados |

- `scripts/build-pos.mjs` genera la UI de producto quitando los bloques `lab:start/lab:end` y verifica que no quede nada. Escanea el ejecutable de producto: ninguna de las 8 cadenas de sobrescritura de laboratorio aparece (el de laboratorio contiene 3, control negativo).
- Ventana maximizada, mínimo 640x480. El mínimo anterior (1024 px lógicos) no cabía en 1366x768 al 150 %.
- Datos protegidos en `%LOCALAPPDATA%\mx.runly.pos\local-identity` (DPAPI de la cuenta).
- Sin ERP ni terminal externa para operar; sin Launcher.
- **Pendiente:** icono y marca propios (usa los iconos del prototipo).

## 8. Instalación, actualización y desinstalación (`apps/local-runtime/scripts/install-lab.mjs`, 8/8)

| Paso | Resultado |
|---|---|
| I0 | Instaladores rc.1 y rc.2 coinciden con su SHA-256 |
| I1 | Instalación silenciosa por usuario: programa, desinstalador, entrada HKCU, acceso del menú Inicio |
| I2 | Abre en el asistente, se aprovisiona por HTTPS y descarga; almacén en `%LOCALAPPDATA%\mx.runly.pos.lab` |
| I3 | Caja abierta y 5 ventas pendientes sin conexión |
| I4 | Actualización interrumpida a propósito, luego completa a rc.2: misma identidad, caja abierta y 5 pendientes |
| I5 | Las pendientes se consolidan una vez por HTTPS |
| I6 | Desinstalación silenciosa: quita programa y entrada, conserva el almacén con 2 pendientes |
| I7 | Reinstalación: retoma la identidad y consolida las 2 pendientes (7 órdenes, ninguna duplicada) |

- La desinstalación nunca borra datos: el gancho `NSIS_HOOK_PREUNINSTALL` anula la casilla de borrado, con aviso en modo interactivo.
- **Hallazgo:** si la aplicación se cerró por la fuerza, la primera desinstalación silenciosa puede abortar sin mensaje en la comprobación de "aplicación en uso" de Tauri (Restart Manager). Programa y entrada quedan; los datos nunca se tocan. Tras un cierre normal funciona al primer intento (verificado); repetirla también funciona. Documentado en el procedimiento.
- Actualizaciones firmadas: solo contrato (sección 9). No hay actualizador.

## 9. Firma y cadena de suministro

Artefactos (sin firmar, `distributable: false`), construidos desde el commit `8446fee1c`, árbol de `apps/local-runtime` limpio:

| Artefacto | Bytes | SHA-256 |
|---|---|---|
| Producto `runly_local_runtime.exe` 0.9.0-rc.1 | 15912448 | `af647b9895e53d10e91c6d973ca967fdc3863f3102f2bc04e6229122e1bda8bc` |
| Producto `Runly POS_0.9.0-rc.1_x64-setup.exe` | 4243589 | `2512090ea4126137596c17015beb5eb6be1c6ad1cc1a907df657ee7208357678` |
| Laboratorio `runly_local_runtime.exe` 0.9.0-rc.1 | 15986176 | `250ac8c18de58a70e3926a8ab322a568ef05ce133b186ccd48983717316e1263` |
| Laboratorio `Runly POS LAB_0.9.0-rc.1_x64-setup.exe` | 4258002 | `04bfd42bca0b059001809fed19d935fce2ee01e14bcbb3de3ad5e25877074b5e` |
| Laboratorio `runly_local_runtime.exe` 0.9.0-rc.2 | 15986176 | `cd8d711e1b0b4a9c22632dcf3a355842abffd57148a2f463923fd44dbc507a39` |
| Laboratorio `Runly POS LAB_0.9.0-rc.2_x64-setup.exe` | 4258130 | `29925af3b3b0cacabcafe9ad2c2b7d47a48bd348f44ac40a676c723e1f664b72` |

Rutas: `apps/local-runtime/dist/<variante>-<versión>/` con su `artifacts.json` (no versionado). No se comprobó que la compilación sea reproducible byte a byte: el hash identifica el archivo entregado.

- **Firma:** ninguna. Authenticode y firma de actualizaciones pendientes; no se afirma firma.
- **OSV** sobre `Cargo.lock` (469 crates): 21 con avisos. Corregidos con parches semver, solo en el lockfile: `rustls`, `rustls-webpki`, `webpki-roots`, `serde_json`, `url`, `anyhow`, `tokio`, `quinn-proto`, `quinn-udp`. Rust 77/77 y todos los laboratorios en verde después.
- **Quedan 12:**
  - `libsqlite3-sys` 0.30.1: CVE de SQLite en C; el arreglo exige subir `rusqlite` de versión mayor. **Condición antes de producción.**
  - Sin mantenimiento, sin vulnerabilidad: `chrono`, `proc-macro-error`, `unic-*` (5).
  - No aplicables en Windows o en ejecución: `glib` (Linux), `cookie` (solo con fork), `quick-xml` y `serde_with` (herramientas de compilación de Tauri).
- La UI del POS no usa dependencias npm.

## 10. HTTPS release (P0)

| Opción | Evaluación |
|---|---|
| 1. Certificado público real | Requiere un dominio y DNS: no autorizado. Pendiente para el piloto |
| 2. CA de laboratorio en el almacén de Windows | Descartada: `reqwest` con `rustls` usa raíces webpki propias, no las de Windows; además instalar certificados en el equipo no estaba autorizado |
| 3. Compilación de laboratorio con una CA de laboratorio | **Hecha.** No equivale al binario final; por eso el binario de producto se prueba por separado |

Laboratorio (`apps/local-runtime/scripts/https-lab.mjs`, sobre el binario release de laboratorio):

- `http://` rechazado antes de enviar nada (`HTTPS_REQUIRED`).
- Certificado autofirmado y nombre de host incorrecto rechazados (`TLS_CERTIFICATE_REJECTED`), sin enviar credenciales.
- Sobre HTTPS: aprovisionamiento por el asistente real, catálogo, folios, cupos y perfil de comprobante; ventas consolidadas una vez; acuses; renovación; revocación; instancia desactualizada.
- El binario de **producto** con las mismas variables rechaza la CA de laboratorio e ignora la carpeta de datos (H14, H15).
- Recuperación supervisada por HTTPS: cubierta por refund-lab (HTTP de laboratorio) y por el mismo cliente HTTP único. No se repitió por HTTPS: parcial.

## 11. Claves de firma y autoridad de recuperación (P0)

Revisión de `offline-device-service.js`:

- **Producción:** clave en `RUNLY_OFFLINE_SIGNING_KEY`. Sin ella, la emisión falla cerrada (`KEY_NOT_CONFIGURED`). Una clave privada en `instance_config` solo se usa con `RUNLY_OFFLINE_ALLOW_DB_KEY=true` (laboratorio) y se borra al migrar a la variable.
- **Rotación:** la clave anterior endosa a la nueva; las cajas la aceptan al renovar. Se conservan hasta 5 claves públicas anteriores.
- **Retroceso:** la caja exige serie de grant creciente y marca de tiempo máxima (anti-retroceso), comprobado en Rust en fases previas.
- **Brechas:**
  1. **No hay retirada de una clave comprometida.** Sigue entre las anteriores, verificando grants y pudiendo endosar otra. Propuesta: lista de `kid` revocados en el manifiesto de confianza, firmada por la clave de recuperación, que la caja aplica antes que cualquier endoso.
  2. **La autoridad de recuperación usa la misma clave operativa.**
- **Propuesta de custodia:** clave de recuperación Ed25519 separada, generada fuera de línea, con dos custodios y guardada en un HSM o token físico. Su clave pública se fija en la caja al aprovisionar. Solo firma la revocación de claves y las autorizaciones de recuperación. Nunca en `instance_config` ni junto a la clave operativa.
- Solo se usaron claves sintéticas.

## 12. Almacenamiento y DPAPI

- **Escaneo en reposo** (H13b), sobre almacén, WAL, respaldo y paquetes, en UTF-8 y UTF-16: sin PIN, contraseña ni token de sesión.
- En claro en `store.db`/WAL: nombres del catálogo y serie de folios (metadatos de catálogo, por diseño, para la búsqueda local). El respaldo no los contiene en claro.
- Las ventas viajan en cuerpos sellados.
- **DPAPI entre cuentas:** `apps/local-runtime/scripts/dpapi-cross-account.ps1` crea una cuenta local temporal (requiere elevación). No se ejecutó: el equipo es Windows 11 Home sin VM ni autorización para crear cuentas. Procedimiento: ejecutar el script en una VM o un equipo autorizado; el resultado esperado es "other account: OPEN_FAILED".

## 13. Restauración y clonado

- Respaldo y restauración en la misma cuenta, verificación de integridad y rechazo de un almacén más nuevo: probados en F01-D y en Rust.
- **Clonado a otra cuenta o equipo:** el material de claves está ligado a DPAPI de la cuenta, así que una copia no debería abrir. Sin prueba hasta ejecutar la sección 12.
- **Clonado en la misma cuenta** (copiar la carpeta): dos procesos con la misma identidad emitirían folios repetidos. La serie de folios en la instancia detecta el duplicado y lo manda a conciliación (F02-E), pero no hay bloqueo local. Riesgo documentado; la guía prohíbe copiar la carpeta.

## 14. Recuperación y conciliación

- Revocación por HTTPS con datos conservados (H13).
- Recuperación supervisada de una caja revocada con devoluciones, una sola vez, y repetición sin efectos (refund-lab R15, R16, sobre el binario debug y con pase release).
- Permisos (API, PG, navegador): 15/15 en `scripts/verify-pos-offline-refunds-erp.mjs`, que incluye el rechazo 403 de la transferencia sin `identity.devices.revoke` y la vista del encargado sin el botón.

## 15. Aprovisionamiento

- **Desde la caja** (`ui/setup.js`):
  1. Dirección, correo y contraseña del administrador; las credenciales no se guardan.
  2. Empresa (se omite si hay una sola).
  3. Sucursal y caja, con aviso si falta la serie de folios del dispositivo.
  4. Vigencia.
  5. Operadores con PIN y confirmación.
  6. Vinculación y primera descarga con lista de comprobación.
- "Ir a la caja" solo con catálogo y folios. El runtime rechaza vender sin ellos de todas formas.
- **Desde el ERP:** `GET /offline-devices/provision-options` lista empresas, sucursales, cajas y usuarios según `identity.devices.provision`. No hace falta copiar identificadores.
- Verificado por el DOM real del binario release (H6-H8).

## 16. UX

- **Matriz emulada (CDP):** asistente y pantalla de venta en 1024x768, 1280x720, 1366x768 y 1920x1080, al 100/125/150 % y en claro y oscuro, con caja abierta. Sin desbordamiento horizontal en las 48 combinaciones (H5b y H9c, 24 cada una). El ancho CSS se reduce como lo hace el escalado de Windows.
- Capturas en `%TEMP%\runly-f02f-shots`.
- **Pendiente con hardware real:** escalado de Windows real, pantalla táctil, escáner HID físico. El teclado (F2-F12, Enter, Esc) está probado en till-lab y receipt-lab.

## 17. Configuración administrativa

- Todos los controles nuevos están conectados a su contrato: asistente (comandos `identity_provision_options`, `identity_provision`, `sync_run`) y diagnóstico (comandos de solo lectura).
- Las pantallas de administración POS del ERP (series, cupos, perfil de comprobante, dispositivos) se verificaron por uso en las verificaciones ERP de F02-E/E2, no con una auditoría control por control en esta fase: parcial.

## 18. Impresión

receipt-lab 21/21 con pase release: el trabajo AUTO se inserta en la transacción de la venta; reimpresión con marca de copia; 58/80 mm; una impresora que rechaza nunca bloquea la venta (P4: mediana 77 ms, p95 82 ms con AUTO). Impresora física: pendiente (hardware).

## 19. Diagnóstico

Botón "Diagnóstico", disponible sin operador ni aprovisionamiento. Informe `runly.pos-diagnostics/v1` construido por lista blanca:

- versión, identificador, compilación, esquema local, protocolos y TLS;
- últimos 6 caracteres de los identificadores;
- conteos de operadores y capacidades;
- estado del almacén, del catálogo y comercial.

Prueba de fugas (H12): sin PIN, contraseña, token, nombres ni identificadores completos. Copiar o guardar como archivo.

## 20. Rendimiento

| Medición (release, sin conexión) | p50 | p95 | máx |
|---|---|---|---|
| Confirmación del cobro, IPC (https-lab, n=60) | 5.4 ms | 6.2 ms | 8.3 ms |
| F8 a "Venta confirmada" por la UI (https-lab, n=30, corridas previa y final) | 72 / 80 ms | 85 / 97 ms | 87 / 144 ms |
| F8 a "Venta confirmada" por la UI (till-lab, n=30, dos corridas) | 74 / 83 ms | 83 / 135 ms | |
| Con impresión AUTO (receipt-lab) | 77 ms | 82 ms | |

- **Investigación de la regresión** (F02-C 74/85, F02-D ~82, F02-E 111-135): con el método de F02-C (UI, release, sin conexión, una caja) se obtiene 72/85. La confirmación en sí tarda unos 6 ms.
- Las cifras de F02-E salieron de corridas con más carga en el equipo. La segunda corrida de till-lab (p95 135 ms) se hizo con otros procesos pesados activos.
- **Conclusión:** variación por carga del equipo, no por el código. Sin cambios de criptografía ni fsync.
- Objetivo p95 < 300 ms: cumplido en todas las corridas.

## 21. Laboratorio integral (§24)

Los 30 pasos están cubiertos, pero repartidos; no hay una corrida única:

| Pasos del §24 | Cubiertos por |
|---|---|
| Backend real, instalación real, aprovisionamiento por HTTPS, actualización con pendientes, desinstalación, reinstalación | install-lab |
| HTTPS, certificados inválidos, revocación, diagnóstico, instancia desactualizada | https-lab |
| Caja, cobro, fallas, cortes | till-lab |
| Comprobantes e impresión | receipt-lab |
| Dos cajas simultáneas, devoluciones, recuperación | refund-lab |
| ERP, permisos, compatibilidad | verificaciones ERP |
| Dos empresas | Pruebas PG de aislamiento de F02-E/E2 |

Unificarlos en una sola corrida queda como mejora: parcial.

## 22. Operación prolongada y 30 días

- **Mes simulado** (F02-E/E2, `bench-pos-commerce-sync.mjs`): precios históricos conservados y respuestas repetidas a 41 días. Es simulación temporal, no días naturales.
- El piloto aporta los días naturales con el protocolo de `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`.

## 23. Volumen y concurrencia

Heredado:

- 10 000 ventas a 23-28 op/s sin degradar la venta en línea (F02-E);
- 100/1000 ventas con devoluciones (F02-E2);
- dos procesos Windows simultáneos (refund-lab).

Sin nueva corrida de volumen en F02-F.

## 24. Regresiones

- **Rust:** 77/77.
- **Laboratorios sobre los binarios finales:** https 21/21, install 8/8, till 30/30, receipt 21/21 y refund 21/21, todos con pase release (2026-12-07).
- **API:** compatibilidad 2/2; instalador 118/118. ERP devoluciones 15/15, ERP compatibilidad 6/6, migraciones 9/9, lint sin errores en los archivos cambiados.
- **Fixture de login compartido** (`scripts/fixtures/bookings/bookings-stack.mjs`):
  - Buscaba "Acceder al sistema"; desde el rediseño del login (`f9b6ec7e2`) el botón dice "Iniciar sesión", y todo script con `loginPage` fallaba en el login.
  - Corregido con esa justificación en el código.
  - El script de devoluciones ERP volvió a usar el fixture compartido.
  - Lo aprovechan los verificadores de Bookings y Ticketing (mismo dueño del repositorio).

## 25. Piloto

Propuesta en `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`:

- comercio minorista en Windows, solo efectivo, cantidades enteras;
- una sucursal, una o dos cajas, vigencia de 7 días;
- criterios de detención y de éxito.

## 26. Procedimiento de staging (no ejecutado)

1. Autorización del dueño y respaldo de la base de staging.
2. Desplegar la imagen del commit candidato con el flujo habitual de imágenes, sin ejecutar migraciones desde Windows.
3. Aplicar migraciones (`docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md`, sección 2); comprobar `GET /pos-compat`.
4. Configurar `RUNLY_OFFLINE_SIGNING_KEY` en el almacén de secretos; sin `RUNLY_OFFLINE_ALLOW_DB_KEY`.
5. Repetir `verify-pos-offline-refunds-erp` y `verify-pos-compat-erp` contra datos de staging adaptados, e instalar la candidata de producto en un equipo de prueba con el certificado real.

## 27. Matriz de capacidades

| Capacidad | Laboratorio | Piloto | Producción |
|---|---|---|---|
| Venta en efectivo sin conexión | Sí | Sí (autorizado) | No habilitada |
| Tarjeta, transferencia, pagos mixtos | No | No | No |
| Cantidades fraccionarias | No | No | No |
| Devolución en efectivo con supervisor | Sí | Sí | No habilitada |
| CFDI | No | No | No |
| Impresión ESC/POS | Simulada | Con prueba de hardware | No |
| Varias cajas por sucursal | Sí (2) | 1-2 | No |
| Actualización automática | No | No (manual) | No |
| Android, Edge | No | No | No |

## 28. Propuesta F03 Edge (no implementada)

- **Objetivo:** un servidor local de sucursal (Edge) que sea la autoridad de folios y cupos de las cajas de una sucursal y sincronice con la instancia. Así se reduce la dependencia de cada caja con la nube y se habilitan varias cajas que comparten existencias sin conexión.
- **Requisitos previos:**
  - clave de recuperación separada y revocación de claves (sección 11);
  - firma Authenticode;
  - SQLite parcheado;
  - un piloto F02 cerrado con días naturales.
- **Primer paso propuesto:** especificación y plan (spec-driven), con el modelo de autoridad de folios delegada y su recuperación. No iniciado.

## 29. Riesgos residuales y condiciones

**Condiciones del piloto:**

1. Certificado público válido en la instancia del piloto y prueba del binario de producto contra él.
2. Instancia actualizada con el procedimiento y `GET /pos-compat` en `ok`.
3. Revisión manual en el equipo del piloto: escalado de Windows real, escáner y, si se usa, impresora.
4. Autorización explícita del dueño; SHA-256 del instalador verificado en el equipo.

**Antes de producción:**

5. Firma Authenticode.
6. Retirada de claves comprometidas y clave de recuperación separada.
7. `rusqlite`/`libsqlite3-sys` actualizados.
8. DPAPI entre cuentas en una VM.
9. Icono y marca.
10. Días naturales de piloto sin incidencias.

**Abiertos:**

11. Tiempo de espera de F8 en 1 de 3 corridas (sección 3).
12. Desinstalación silenciosa tras cierre forzado (sección 8).
13. Clonado en la misma cuenta (sección 13).
14. Operador no cotejado contra el grant en la instancia (heredado de F02-E).

## 30. Archivos

- **Runtime:**
  - `apps/local-runtime/src-tauri/src/{net.rs, lib.rs, commands.rs, commerce_cmd.rs}`
  - `Cargo.toml`, `Cargo.lock`, `permissions/local-identity.toml`
  - `tauri.pos.conf.json`, `installer-hooks.nsh`
- **UI:** `apps/local-runtime/ui/{setup.js, diag.js, app.js, index.html, sync.js}`
- **Construcción y laboratorios:**
  - `apps/local-runtime/scripts/{build-pos.mjs, lab-release.mjs, lab-tls.mjs, https-lab.mjs, install-lab.mjs, till-lab.mjs, receipt-lab.mjs, refund-lab.mjs}`
- **Instancia:**
  - `apps/api/src/lib/pos-offline-compat.js` (+ prueba)
  - `apps/api/src/index.js`
  - `apps/api/src/services/offline-device-service.js`, `apps/api/src/routes/offline-devices.js`
- **ERP:** `apps/desktop/src/modules/runly.identity/screens/DevicesScreen.jsx`, `retailErrors.js`
- **Verificación:**
  - `scripts/{verify-pos-migrations-upgrade.mjs, verify-pos-compat-erp.mjs, verify-pos-offline-refunds-erp.mjs}`
  - `scripts/fixtures/bookings/bookings-stack.mjs`
  - `infra/installer/__tests__/notes-storage-gate.test.js`, `scripts/tests/api-entrypoint.test.mjs`
- **Documentos:**
  - `docs/{RUNLY_POS_WINDOWS_PILOT_GUIDE.md, RUNLY_POS_WINDOWS_RELEASE_CHECKLIST.md, RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md}`
  - anexo 32 de `docs/RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md`
