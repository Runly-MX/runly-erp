# Runly POS F02-D: comprobantes offline, impresión local, historial documental y recuperación

Fecha: 2026-12-06. SHA inicial: `dd2f02266` (cierre de F02-C); el primer commit propio se apoya en `9829893b0` (ajeno, MirAI). SHA final: el commit que contiene este informe (`git log -1 -- docs/RUNLY_POS_F02D_RECEIPTS_PRINTING.md`). Commits propios: `4d0c28fc1` (motor de representación compartido), `a1cead19e` (perfil de comprobante en el servidor), `c9df43601` (documentos e impresión en el dispositivo), `86836e423` (interfaz nativa, laboratorio integrado, prueba de aislamiento), `ec3e5d6fe` (aserción del corte en `till-lab`) y el de este informe (`git log --grep "F02-D"`). Entre ellos hay commits ajenos de Home/MirAI (`8b8c175e0`, `a2accb010`, `a964470c8`) que no forman parte de la fase.

Sin push, sin despliegue, sin publicar paquetes, imágenes ni instaladores, sin tocar bases reales ni VPS. Todas las ventas y documentos de esta fase son **datos sintéticos de laboratorio**. Una venta "confirmada en esta terminal" sigue **pendiente de sincronizar** (`PENDING_SYNC`): no está consolidada en el servidor; eso es F02-E. El cobro offline **no** está habilitado en producción. "Enviado a la impresora" significa que el administrador de impresión de Windows aceptó el trabajo; **no** es impresión física confirmada. No se conectó ninguna impresora térmica real: ninguna impresora física queda certificada.

Leyenda de estado:

- **Probado**: implementado y probado (Rust sobre SQLite real, prueba PostgreSQL real y/o laboratorio integrado con el binario Windows real).
- **Sin prueba física**: implementado y probado con la impresora virtual de Windows, sin hardware térmico.
- **Diseñado**: contrato escrito, sin implementación.
- **Pendiente**: no hecho.
- **Bloqueado**: no se puede hacer dentro del alcance autorizado.

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| Comprobantes inmutables | APTO | Snapshot `runly.receipt-snapshot/v2` sellado (AES-GCM) con hash verificado; copia el encabezado y la presentación del perfil vigente al cobrar; cambiar precio, impuesto o perfil después no altera el documento emitido (Rust + laboratorio S1) |
| Folios visibles | APTO | El folio de serie (`LAB-C01-00000001`) es el identificador principal en el dispositivo y en los comprobantes del servidor; búsqueda por folio en ambos |
| Compatibilidad histórica | APTO | Snapshots v1 (F02-C) se siguen leyendo y representando (vectores `v1-single`, `close-v1`); en el servidor el número anterior aparece como "Ref. anterior" |
| Renderizado de 58 mm | APTO | 32 columnas; todas las líneas caben (vectores + laboratorio P3) |
| Renderizado de 80 mm | APTO | 48 columnas (vectores + P3); columnas configurables 24-64 |
| Configuración de marca | APTO | Perfil versionado por empresa con logotipo PNG validado en el servidor y otra vez en el dispositivo; un logotipo con bytes extra se rechaza (S0, D1) |
| Impresión Windows | APTO CON CONDICIONES | GDI por el spooler, probado con "Microsoft Print to PDF" (sin hardware térmico); sin prueba física |
| Impresión silenciosa | APTO | Nunca abre diálogo: una impresora que pide archivo se rechaza (`PRINTER_NEEDS_DIALOG`); la UI no la ofrece |
| Cola persistente | APTO | `print_job` en SQLite; intención AUTO dentro de la transacción de la venta; estados QUEUED, SENDING, SUBMITTED, FAILED, UNKNOWN, CANCELLED, PRINTED_CONFIRMED |
| Recuperación | APTO CON CONDICIONES | Cierre abrupto tras aceptar el trabajo deja UNKNOWN, nunca reintento automático (U1); sin tiempo límite para un spooler colgado (sección 21) |
| Reimpresión | APTO | Copia marcada, con fecha, operador y motivo en el papel; auditoría; cero efectos comerciales (R1, R2) |
| Exportación | APTO | PDF silencioso por la impresora virtual o HTML de respaldo, a `Documentos\Runly POS\Comprobantes` (X1) |
| Historial | APTO | Paginación keyset sin duplicados; filtros por folio, fecha, operador, importe y estado de impresión (H1, H2) |
| Cortes | APTO | Documento desde el cierre inmutable `runly.cash-close/v2` con nombres y hora local; requiere `pos.caja.close` (C1) |
| Integridad financiera | APTO | Imprimir, reimprimir, fallar, exportar o recuperar no cambia filas de venta, pago, existencias, efectivo, journal, folios ni outbox (R2 + Rust) |
| Seguridad | APTO CON CONDICIONES | Capacidades nuevas en el grant; aislamiento por empresa y terminal; notas de reimpresión y perfil en claro (sección 15); equipos provisionados antes necesitan reprovisión |
| Rendimiento | APTO CON CONDICIONES | Mediana release sin cambio frente a F02-C; p95 más disperso en esta máquina (sección 17); sin laboratorio HTTPS release |
| Interfaz | APTO CON CONDICIONES | Panel posterior al cobro, historial, vista previa, impresoras, cola y cortes probados con teclado real; capturas claro/oscuro; sin revisión de accesibilidad automatizada en el runtime |
| Windows | APTO CON CONDICIONES | Flujo completo en debug y release sobre el binario real; sin instalador ni otro equipo |
| Android | NO APTO | Sin cambios; la impresión devuelve `PRINTING_UNSUPPORTED_PLATFORM` fuera de Windows |
| Compatibilidad física | NO APTO | Ninguna impresora térmica, cajón ni lector conectado; el ESC/POS de referencia solo genera bytes |
| Commerce PostgreSQL | APTO | Ver 19.4 |
| Build web | APTO | Ver 19.4 |
| Inicio de F02-E | APTO CON CONDICIONES | Sección 23; la recuperación de terminales revocadas es su primera prioridad |

## 2. Arquitectura documental

```
venta confirmada (una transacción SQLite, F02-C)
  ├─ snapshot v2 sellado: líneas, totales, pagos, encabezado del perfil, presentación, hora local
  └─ print_job AUTO (QUEUED) si la terminal imprime automáticamente   <- misma transacción
después del commit (nunca dentro):
  pos_doc   (síncrono, bajo el lock): perfil, impresora, historial, vista previa, encolar, resolver
  pos_print (asíncrono): claim QUEUED/FAILED -> SENDING (commit) -> spooler sin lock -> SUBMITTED/FAILED (commit)
```

- Un solo motor de representación: `packages/local-identity/src/receipt-layout.js` (referencia JS, también usada por el servidor) y su port línea a línea `src/receipt.rs`, fijados por 22 vectores compartidos (`tests/receipt_vectors.json`, generados con `scripts/make-receipt-vectors.mjs`). La salida es una lista de líneas `{t, b}` más un logotipo opcional; de ahí salen HTML, texto, GDI y ESC/POS.
- Rust autoriza, representa e imprime. La interfaz (`ui/docs.js`) solo muestra lo que Rust devuelve.

## 3. Compatibilidad de folios

- Dispositivo: el folio de serie es el identificador visible en el panel posterior al cobro, el historial, la vista previa, el papel y el nombre del archivo exportado.
- Servidor: `document()` añade `header.folioText` y `folioNumber`; el comprobante muestra el folio de serie como principal y el número interno anterior como "Ref. anterior" (`ReceiptDialog.jsx`, `OrderDetailDialog.jsx`). La lista de órdenes busca por folio (`#123` o `SUC-C01-00000001`).
- Ningún folio se renumera; ningún comprobante histórico se modifica.

## 4. Formatos térmicos

58 mm = 32 columnas, 80 mm = 48, rango permitido 24-64 por terminal. Ajuste de texto por palabras, importes alineados a la derecha, agrupación de miles, tasas de impuesto, moneda, caracteres especiales normalizados (controles y marcas bidi eliminados), nombres largos y variantes en varias líneas (vectores `v2-full`, `v2-many`, `v2-special`, `v2-mixed-tax`). El aviso "No es un CFDI" / "No es un comprobante fiscal" aparece siempre.

## 5. Configuración de marca

- Servidor: tabla `PosReceiptProfile` (migración aditiva `20270130000000_pos_receipt_profile`), una fila por empresa con versión optimista y bloqueo consultivo; nombre, domicilio, teléfono, RFC, agradecimiento, promoción, política de cambios, banderas de presentación, ancho y logotipo PNG (máx. 64 KB y 576 px, solo fragmentos de imagen, sin datos tras IEND). Panel de administración con vista previa 58/80 mm (`ReceiptProfilePanel.jsx`). Auditoría `pos.receipt.profile.update`.
- Dispositivo: `GET /offline-devices/sync/receipt-profile` firmado; `profile_install` nunca reemplaza una versión más nueva por una más vieja, valida el PNG otra vez (decodificación completa) y descarta un logotipo inválido sin bloquear el perfil.
- Solo los documentos nuevos usan el perfil nuevo: cada venta copia encabezado y presentación a su snapshot (laboratorio S1).

## 6. Motor de representación

Ver sección 2. El servidor usa `layoutReceipt(modelFromServerDocument(...))` con `receiptHtml` / `receiptText`; el dispositivo `layout_sale` / `layout_close` con `receipt_html`. Paridad exacta por vectores (pruebas JS y Rust). El HTML escapa todo el texto, no lleva scripts y embebe el logotipo como `data:image/png`.

## 7. Impresión Windows

`src/print.rs`: `CreateDCW("WINSPOOL", impresora)`, fuente Consolas ajustada para que exactamente N columnas llenen el ancho imprimible (48 mm en papel de 58, 72 mm en papel de 80), margen configurable 0-10 mm, logotipo umbralizado a 1 bit con `StretchDIBits`, paginación. `StartDocW` devuelve el id del trabajo del spooler y `GetJobW` su estado. Antes de enviar se rechaza una impresora inexistente, fuera de línea, sin papel o con error. Todo corre en `spawn_blocking`, sin el lock del runtime.

Compatibilidad comprobada: "Microsoft Print to PDF" (laboratorio, archivo de salida dado por el propio laboratorio). Pendiente: cualquier impresora térmica real, por USB, red o Bluetooth.

## 8. Cola persistente y separación venta/impresión

- `print_job(job_id, doc_kind SALE|CASH_CLOSE|TEST, doc_id, origin AUTO|MANUAL|REPRINT|TEST, copy, state, printer, attempts, spool_job, error, note, ...)` con triggers que impiden borrar y cambiar campos de identidad.
- La intención AUTO se inserta dentro de la transacción de la venta (un rollback de la venta no deja trabajo; prueba Rust), a lo sumo una por venta. El envío ocurre después del commit y nunca bloquea la siguiente venta.
- `copy` se decide al encolar: es copia si es REPRINT o si otro trabajo del mismo documento pudo haber producido papel (SENDING, SUBMITTED, UNKNOWN, PRINTED_CONFIRMED). Nunca se imprimen dos originales (U2).
- Solo una persona confirma el papel: "Si salió el papel" -> PRINTED_CONFIRMED; "No salió" -> FAILED (reintentable).

## 9. Recuperación de trabajos

- Al abrir el almacén, todo trabajo en SENDING pasa a UNKNOWN (`INTERRUPTED_WHILE_SENDING`). UNKNOWN nunca se reclama ni se reintenta automáticamente; despacharlo se rechaza (`JOB_NOT_DISPATCHABLE`).
- Laboratorio U1: proceso abortado justo después de que el spooler aceptó el trabajo (`RUNLY_LR_PRINT_FAULT=abort-after`): tras reiniciar la venta existe una vez, el trabajo está en UNKNOWN con 1 intento y el PDF sí se generó, que es justo el caso que exige la decisión humana.
- Fallas simuladas (solo debug): `fail`, `offline`, `slow`, `abort-before`, `abort-after` (el laboratorio ejecuta `fail`, `offline` y `abort-after`).

## 10. Reimpresión

Desde el snapshot inmutable, nunca desde el catálogo vigente. Marca "*** COPIA ***" y una línea "Reimpresión <hora local> por <operador> (<motivo>)". Auditoría `receipt-reprint`. Laboratorio R2: mismas filas en venta, pago, existencias, efectivo, journal, folios y outbox antes y después; mismo efectivo esperado; ninguna entrada nueva en el journal.

## 11. Historial

`pos_doc history`: paginación keyset por `(created_at, sale_id)` descendente, filtros por folio, rango de fechas, operador, sesión, importe mínimo/máximo, estado de sincronización y estado de impresión. Los filtros de importe se aplican tras descifrar, con un tope de 5 000 filas examinadas (`scanCapped`, la UI pide afinar). F10 abre el historial; "Mostrar más" carga la página siguiente.

## 12. Exportación

`pos_print export` escribe en `Documentos\Runly POS\Comprobantes` (en debug, `RUNLY_LR_EXPORT_DIR`); la ruta nunca viene de la UI. PDF por la impresora virtual de Windows con ruta fijada (sin diálogo); si no existe, HTML. Ctrl+E exporta el documento en pantalla. La exportación es una copia voluntaria fuera del almacenamiento protegido (sección 15). Auditoría `doc-export`.

## 13. Cortes

Documento del cierre inmutable (`runly.cash-close/v2`: encabezado, quién abrió y quién cerró con nombre, hora local de apertura y cierre, fondo, ventas en efectivo, entradas, retiros, correcciones, esperado, contado, diferencia, motivo, autorizó, movimientos, estado de sincronización, "Documento interno de caja. No es un comprobante fiscal."). Solo para cajas cerradas (`SESSION_NOT_CLOSED`). La política de cierre ciego se respeta: el documento existe solo después del cierre, cuando el esperado ya se reveló al operador. Ver, imprimir y exportar requieren `pos.caja.close`.

## 14. QR y códigos de barras (Diseñado)

No se imprimen todavía. Contrato para una fase posterior:

- Contenido: `RUNLY1|<folio>|<commercialId corto>`, sin importes, nombres, tokens, PIN ni URL. Sirve para buscar el documento en el propio POS (escáner en el historial) y, después de F02-E, en el servidor.
- No hay URL pública de consulta: un documento que no está en el servidor no se promete consultable en línea. Cuando exista una consulta pública autorizada tras sincronizar, el QR podrá llevar `https://<instancia>/app/p/receipts/<token>` con un token de consulta emitido por el servidor, nunca el id interno.
- Nada que imite un sello o QR fiscal del SAT.

## 15. Protección de información

| Lugar | Estado |
|---|---|
| `store.db` / WAL | Comprobantes, pagos, cortes y movimientos sellados con AES-GCM (heredado); verificado sin aviso de comprobante, importes recibidos ni cuerpos de corte en claro (Z2) |
| Perfil de comprobante | En claro en `receipt_profile` (datos públicos del negocio: nombre, domicilio, RFC); logotipo en `brand_asset` |
| Cola de impresión (`print_job`) | Estado, impresora, errores en claro; la nota de reimpresión guarda en claro el nombre del operador y el motivo escrito. Riesgo bajo, anotado (sección 21) |
| Journal / outbox | Sin cambios: imprimir no escribe en ellos |
| Spooler de Windows | Mientras un trabajo está en la cola de Windows, su contenido (texto del ticket) queda en los archivos del spooler bajo control del sistema operativo: **no** está protegido por el cifrado de SQLite |
| Exportaciones | Copias voluntarias en Documentos, legibles por el usuario de Windows; no son almacenamiento protegido |
| Archivos temporales | Ninguno propio: el renderizado es en memoria |
| Logs y auditoría | Eventos sin contenido del documento (`print-submitted`, `print-failed`, `receipt-reprint`, `doc-export`, `print-printerSet`, `print-resolve`) |
| Tarjetas | No existen pagos con tarjeta offline; nada que almacenar |

## 16. Interfaz y atajos

- Tras cobrar: "Comprobante: Enviado a la impresora (no confirmado)" (o el estado real), "Imprimir comprobante (Ctrl+P)", "Ver comprobante". Un fallo dice "No se imprimió: <motivo>. La venta está registrada; puedes reintentar."
- Ventas (F10), Impresiones (F11), Cortes, Impresora (gestión, requiere `pos.settings.manage`).
- Ctrl+P imprime o reimprime el documento en pantalla (y evita el diálogo de impresión del WebView); Ctrl+E exporta a PDF. F2, F4, F8, F9 y Enter siguen siendo de la venta.
- Correcciones encontradas por las capturas del laboratorio: la vista previa recortaba la derecha del ticket de 80 mm (ancho calculado sin margen ni barra de desplazamiento) y la cola mostraba el código crudo `INTERRUPTED_WHILE_SENDING`; ambas corregidas antes de la corrida final.

## 17. Mediciones

### 17.1 Binario release sin conexión (laboratorio, paso P4, 30 ventas por la UI)

Misma máquina y mismo día; "MANUAL" es la terminal sin impresión automática (camino F02-C más la consulta del perfil), "AUTO" es la terminal con impresión automática hacia una impresora que rechaza (el PDF pide diálogo en release), es decir, con trabajo creado en la transacción y envío fallido después.

| Medición (ms) | 1 000 productos | 10 000 productos | Referencia F02-C (cierre) | `till-lab` hoy (F02-C, misma máquina) |
|---|---|---|---|---|
| F8 a venta confirmada, MANUAL, mediana / p95 | 82 / 105 | 83 / 110 | 74 / 85 | 80 / 89 |
| F8 a venta confirmada, AUTO, mediana / p95 | 82 / 95 | 84 / (ver nota) | - | - |
| Página de historial (25) | 5.9 | - | - | - |
| Vista previa 80 mm | 4.8 | - | - | - |
| Lista de trabajos (50) | 5.4 | - | - | - |
| Arranque en frío release | 1 805 | 600 | - | 755 |

- La mediana no cambia de forma apreciable frente a F02-C medido el mismo día (80 -> 82); el p95 varía entre corridas (ejecuciones anteriores del mismo laboratorio dieron 110-160 ms en MANUAL y AUTO por igual), por lo que la dispersión no se atribuye a la impresión. Con 30 muestras en un equipo de desarrollo el p95 no es estable: medición indicativa, no certificación.
- La impresión nunca entra en el tiempo de la venta: los 30 trabajos AUTO del release terminaron en FAILED `PRINTER_NEEDS_DIALOG` y ninguna venta esperó por ellos.
- Nota: en la corrida de 10 000 productos el registro de métricas se truncó en la salida; la comprobación P4 (< 300 ms de mediana en AUTO y MANUAL, 30 trabajos FAILED) pasó.
- Binario debug (no representativo): primera venta por la UI 266-388 ms.

### 17.2 Laboratorio HTTPS release: no realizado

Igual que en F02-C: la provisión y la sincronización del laboratorio usan HTTP por loopback en el binario debug; el release no relaja TLS y no hay certificado de laboratorio de confianza. Pendiente.

## 18. Revocación y recuperación de ventas pendientes

Comprobado (`till-lab` V1 sigue pasando hoy): al revocar, el equipo deja de operar y el almacén con todas las ventas, pagos, cortes y comprobantes queda en disco; nada se borra. Los documentos pasan por el mismo control de capacidades del grant, por lo que tampoco se muestran ni imprimen tras la revocación (por construcción; el laboratorio F02-D no revoca). No se concedió acceso a una terminal revocada.

Contrato de recuperación supervisada (Diseñado; implementación obligatoria en F02-E):

1. **Separación de accesos**: el acceso comercial ordinario (vender, ver, imprimir) termina con la revocación. La recuperación es otro camino que no usa el grant revocado.
2. **Autenticación**: un administrador con `identity.devices.recover` (nueva) en línea contra la instancia, más el secreto de recuperación del equipo (derivado en la provisión y guardado en la instancia, no en el equipo). Sin conexión no hay recuperación.
3. **Qué sale**: solo las operaciones del outbox (envolturas v2 firmadas por el dispositivo, ya selladas) y los snapshots de comprobantes y cortes, en un paquete cifrado para la instancia (clave pública de la instancia), con manifiesto de conteos y hashes. Nunca un volcado legible en el equipo.
4. **Importación**: la instancia acepta el paquete solo para el `deviceId` revocado, verifica firmas, cadenas `dependsOn` e idempotencia, y lo marca `RECOVERED_AFTER_REVOCATION` para conciliación humana (F02-E, sección 23).
5. **Datos ya disponibles para F02-E**: envolturas v2 de venta, pago, movimiento, apertura y cierre; snapshots v2; folios emitidos; consumos de cupo; journal con hash.

## 19. Pruebas y regresiones

### 19.1 Runtime Rust

`cargo test` con la app por defecto y con `RUNLY_LR_APP_ID=runly.pos`: 64 pasan, 0 fallan, 5 ignoradas en cada variante (las ignoradas son las jornadas largas de rendimiento y la impresión real). Nuevas: `tests/docs.rs` (7: validación de logotipo, versiones de perfil y snapshot, intención AUTO dentro de la transacción y su rollback, ciclo de trabajos con recuperación y reimpresiones sin efectos comerciales, documento de corte, historial keyset con filtros, aislamiento por empresa y terminal), `tests/receipt.rs` (2: paridad con los 22 vectores). `cargo test --test print_win -- --ignored` (impresión real a "Microsoft Print to PDF" con logotipo y varias páginas, rechazo `PRINTER_NEEDS_DIALOG` y `PRINTER_NOT_FOUND`): pasa.

### 19.2 Laboratorio integrado (`apps/local-runtime/scripts/receipt-lab.mjs`)

Binario POS real (debug para el flujo, release para medir), manejado por el puerto DevTools de WebView2 con teclado y ratón reales, contra los routers reales de dispositivos y comercio sobre un PostgreSQL desechable. Sin hardware: los trabajos van a "Microsoft Print to PDF" y el laboratorio comprueba que cada PDF existe y empieza con `%PDF-`. Datos sintéticos; sin 4010/5173.

Resultado: **21/21** con 1 000 productos (corrida final, tras las correcciones de la sección 16). Con 10 000 productos pasó la versión anterior del laboratorio (19/19, sin H2 ni S1, que se añadieron después).

| Paso | Qué comprueba |
|---|---|
| S0 | Serie del dispositivo; el administrador guarda el perfil v1 con logotipo PNG válido; un logotipo con bytes extra se rechaza (400) |
| D1 | Provisión y primera sincronización instalan el perfil v1 con logotipo validado otra vez en el dispositivo |
| D2 | Un cajero no puede configurar la impresora; la UI muestra la impresora PDF deshabilitada ("pide archivo"); AUTO sin impresora y versión vieja rechazados; el supervisor la configura |
| D3 | "Imprimir prueba" genera un trabajo real del spooler (PDF) informado como SUBMITTED, nunca como impreso |
| P1 | Venta por la UI: primero se confirma, después se envía su trabajo AUTO; un trabajo, original, SUBMITTED; el panel dice "Enviado a la impresora (no confirmado)" |
| P2 | Snapshot v2: encabezado del perfil v1, hash del logotipo, hora local, integridad verificada |
| P3 | Vista previa 80 mm (48 col) y 58 mm (32 col): logotipo primero, todas las líneas caben, folio, encabezado, aviso, política de cambios; HTML con logotipo embebido |
| R1 | "Sí salió el papel" -> PRINTED_CONFIRMED; Ctrl+P sobre una venta impresa crea una copia REPRINT con el motivo en el papel |
| R2 | La reimpresión no cambia ninguna fila comercial (lectura directa de SQLite), ni el efectivo esperado, ni el journal |
| F1 | Impresora que falla: venta confirmada con folio, trabajo FAILED `PRINT_FAULT_INJECTED`, aviso "La venta está registrada" |
| F2 | Impresora fuera de línea: FAILED `PRINTER_OFFLINE`; "Reintentar" desde F11 envía el mismo trabajo (uno solo, original, 3 intentos) |
| U1 | Aborto real del proceso justo después de que el spooler aceptó el trabajo: tras reiniciar, una venta (folio 3), trabajo UNKNOWN sin reintento; despacharlo se rechaza |
| U2 | El operador resuelve UNKNOWN como impreso; cualquier impresión posterior de esa venta es copia |
| X1 | Exportación HTML y PDF (Ctrl+E, silenciosa) con folio, encabezado y aviso, sin scripts |
| H1 | 31 ventas: la UI muestra 25 y "Mostrar más" el resto; páginas keyset sin duplicados; filtros por folio, estado de impresión e importe; MANUAL no crea trabajos; un operador sin `pos.orders.read` es rechazado |
| H2 | Filtro por operador; todas las ventas siguen pendientes de sincronizar; una devolución se rechaza |
| C1 | Cerrar desde la UI muestra el documento de corte (esperado, contado, diferencia, quién cerró, aviso); Ctrl+P lo imprime; un operador sin `pos.caja.close` no puede |
| S1 | El servidor cambia precio e impuesto (el precio nuevo llega al dispositivo) y publica el perfil v2; el comprobante emitido se representa idéntico |
| Z1 | Tras reiniciar: 31 ventas, ningún trabajo en SENDING, almacenamiento verificado |
| Z2 | Sin aviso del comprobante, importes recibidos ni cuerpos de corte en claro en `store.db`/WAL |
| P4 | Release sin conexión, 30 ventas MANUAL y 30 AUTO por la UI (sección 17) |

Capturas (claro y oscuro): `f02d-printer-manager`, `f02d-after-sale`, `f02d-sale-detail`, `f02d-jobs-unknown`, `f02d-history`, `f02d-cut-document` en `%TEMP%\runly-f02d-shots` (no se versionan).

### 19.3 Mapa de las 42 pruebas funcionales obligatorias

| # | Prueba | Evidencia |
|---|---|---|
| 1 | Comprobante de venta confirmada | P2, Rust `profile_versions...` |
| 2 | Nuevo folio comercial | P1, P3 |
| 3 | Folio histórico | Vectores v1; servidor "Ref. anterior" (`pos-receipt-profile-postgres.test.js`) |
| 4 | Vista previa 58 mm | P3 |
| 5 | Vista previa 80 mm | P3 |
| 6 | Nombres largos | Vectores `v2-many` |
| 7 | Variantes | Vectores `v2-full` |
| 8 | Descuentos | Vectores `v2-full` |
| 9 | Impuestos | Vectores `v2-mixed-tax` |
| 10 | Moneda | Vectores (MXN y agrupación) |
| 11 | Caracteres especiales | Vectores `v2-special` |
| 12 | Descargar configuración de marca | D1, S1 |
| 13 | Imprimir sin conexión | P1 (todo el flujo es sin conexión) |
| 14 | Seleccionar impresora | D2 |
| 15 | Persistir configuración | D2, reinicios posteriores |
| 16 | Crear trabajo | D3, P1 |
| 17 | Evitar AUTO duplicado | P1 (un solo trabajo), Rust `the_auto_print_intent...` |
| 18 | Impresora desconectada | F2 |
| 19 | Error de impresión | F1 |
| 20 | Recuperar trabajo tras reinicio | U1, Z1 |
| 21 | Resultado desconocido | U1, U2 |
| 22 | Reimprimir | R1 |
| 23 | Sin otro folio | R2 |
| 24 | Sin otro pago | R2 |
| 25 | Sin cambio de stock | R2 |
| 26 | Buscar por folio | H1 |
| 27 | Buscar por fecha | UI F10 (filtro de día) y Rust (`from`/`to`) |
| 28 | Filtrar por operador | H2 |
| 29 | Venta pendiente de sincronizar | H2 |
| 30 | Exportar | X1 |
| 31 | Consultar corte | C1 |
| 32 | Imprimir corte | C1 |
| 33 | Snapshot tras cambio de precio | S1 |
| 34 | Snapshot tras cambio de impuesto | S1 |
| 35 | Contenido tras cambio de plantilla | S1, Rust `profile_versions...` |
| 36 | Acceso sin permiso | D2, H1, C1 |
| 37 | Documentos tras revocación | `till-lab` V1 (almacén intacto); sección 18 |
| 38 | Devoluciones rechazadas | H2 (no existe acción de devolución) |
| 39 | Cierre abrupto tras cobro, antes de imprimir | U1 (aborto real con `abort-after`); `abort-before` no se ejecutó en el laboratorio: el paso SENDING -> UNKNOWN al reiniciar está probado en Rust (`job_lifecycle...`) y SENDING se confirma antes de llamar al spooler |
| 40 | Ventas con impresora no disponible | F1, P4 (30 ventas release con impresora que rechaza) |
| 41 | Aislamiento entre empresas | Rust `another_company_or_terminal...` |
| 42 | Datos sensibles | Z2, sección 15 |

### 19.4 Suites de regresión

| Suite | Resultado |
|---|---|
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 234: 233 pasan, 0 fallan, 1 omitida (antes 230/0/1) |
| PostgreSQL real POS (`scripts/test-pos-commercial-postgres.mjs`, incluye el perfil de comprobante) | 16/16 (antes 13/13) |
| Local Identity (incluye el motor de representación) | 36/36 |
| Offline (`packages/offline`) | 139/139 |
| SDK | 103/103 |
| API POS (`routes/pos/__tests__`) | 82/82 |
| API dispositivos offline | 5/5 |
| Runtime Rust (dos variantes) | 64/64 + 5 ignoradas cada una; `print_win` real pasa |
| `till-lab.mjs` (F02-C) | OK (aserción X1 ajustada, sección 24) |
| `pos-lab.mjs` (F02-B) | OK |
| `receipt-lab.mjs` (F02-D) | 21/21 |
| Build web | `pnpm -C apps/desktop build:web` compila |
| Lint (archivos tocados) | Sin errores |
| Migraciones locales | v1-v6 en cada prueba Rust sobre almacenes nuevos. v6 solo crea tablas e índice (aditiva); **no** se probó una actualización v5 con ventas reales -> v6 |
| Migración central | Aplicada en las bases desechables de las suites PostgreSQL y del laboratorio |
| Fallas heredadas | `notes-storage-gate` y `api-entrypoint` (Windows) no se reejecutaron: F02-D no toca sus archivos; siguen registradas como en F02-C (sección 21) |

## 20. Devoluciones (bloqueadas) y requisitos de F02-E2

Siguen bloqueadas: devoluciones de mercancía, reembolsos, cancelación de ventas confirmadas y anulación de pagos. No existe acción de devolución en el runtime; un carrito pagado no se cancela (`CART_PAID`). Compatibilidad documental preparada: la envoltura v2 admite `REFUND` con `dependsOn`, existe el tipo de folio `REFUND` y el movimiento `REFUND_OUT`, y el motor de representación puede añadir un documento de devolución sin tocar la venta.

Requisitos de F02-E2:

1. **Autoridad sobre la venta original**: solo la terminal que la emitió mientras no esté consolidada; después, la instancia.
2. **Cantidad ya devuelta**: acumulado por línea en el dispositivo, en la misma transacción; nunca más que lo vendido.
3. **Importe reembolsable**: proporcional por línea con el mismo redondeo que la venta (pos-contracts), sin exceder lo cobrado.
4. **Medio de pago**: solo efectivo sin conexión, desde la caja abierta (`REFUND_OUT`), con límite de efectivo disponible.
5. **Supervisor**: PIN de un supervisor distinto del cajero, con motivo.
6. **Folio de devolución**: serie y tipo `REFUND` propios, emitidos en la transacción.
7. **Inventario**: reverso del consumo de cupo o reingreso local según la política de existencias.
8. **Movimientos de efectivo**: `REFUND_OUT` ligado a la devolución.
9. **Identidad permanente**: `commercialId` de la devolución, con `dependsOn` a la venta.
10. **Duplicados**: `opId` persistente e idempotente; una segunda devolución del mismo `opId` repite la respuesta.
11. **Conciliación central**: la instancia rechaza o concilia una devolución cuya venta original no llegó, llegó modificada o ya tuvo otra devolución.
12. La venta original nunca se modifica: la devolución es un documento compensatorio.

## 21. Riesgos residuales y bloqueos

Riesgos:

1. Sin impresora térmica real: anchos de papel, fuentes, corte y logotipo solo comprobados en PDF.
2. Un spooler colgado deja el trabajo en SENDING hasta el siguiente arranque (entonces UNKNOWN); no hay tiempo límite.
3. Equipos provisionados antes de F02-D conservan sus capacidades guardadas hasta reprovisionarse: sin `pos.receipt.read` no ven el historial documental.
4. Nota de reimpresión con nombre y motivo en claro en `print_job` (sección 15).
5. El contenido de un trabajo queda en el spooler de Windows mientras se imprime.
6. La vista previa nativa muestra "[logotipo]" en lugar de la imagen (el papel y la exportación sí la llevan).
7. Un identificador de sesión largo se parte de forma poco legible en el documento de corte.
8. Ventas solo locales hasta F02-E (heredado), y tras una revocación no hay todavía recuperación supervisada (sección 18).
9. Migración de servidor `20270130000000_pos_receipt_profile` aplicada solo en bases desechables propias.

Bloqueo de distribución (heredado, no corregido, instalador sin modificar): **`notes-storage-gate`** falla porque `setup-external.mjs` ejecuta `prisma migrate deploy` antes de la compuerta de Notes Storage. Afecta a la distribución del instalador externo, no al runtime POS. Responsable: el dueño de `infra/installer` (sesión de instalador/distribución); debe resolverse antes de publicar cualquier instalador.

Bloqueos dentro del alcance: ninguno. Fuera de alcance: producción, Device Hub (F04), Ticket Designer (F05), sincronización comercial (F02-E), devoluciones (F02-E2), Android.

## 22. Device Hub: contratos (Diseñado)

Interfaz mínima reutilizable, sin implementación nueva más allá de Windows:

```
Printer   { id, kind: WINDOWS|ESCPOS_USB|ESCPOS_NET|ESCPOS_BT|ANDROID|EDGE, columns, paperMm,
            print(lines, logo?) -> { submitted: bool, spoolRef?, error? }, status() -> { online, paperOut, error } }
Drawer    { open(reason, saleId|movementId) -> result }      // pulso ESC/POS por la impresora; efecto posterior al commit
Display   { show(event: cart.updated | sale.confirmed | idle) }
```

- Entrada única: las líneas del motor compartido. Windows usa GDI (hecho); ESC/POS usa `escposBytes` de referencia (genera bytes de inicio, negrita, avance y corte parcial; **ningún equipo certificado**); USB, red y Bluetooth son transportes de esos bytes.
- El resultado de un adaptador es "enviado", nunca "impreso"; la confirmación de papel sigue siendo humana o, en hardware con estado ESC/POS real, una lectura de estado explícita.
- El cajón es un efecto independiente después del commit, registrado como trabajo con su propio estado; abrir sin venta exige supervisor e incidencia.
- Android y Edge: mismo contrato, implementación en F04.

## 23. Propuesta detallada de F02-E: sincronización comercial

Objetivo: consolidar en la instancia, de forma idempotente y verificable, todo lo que F02-C y F02-D producen en el dispositivo, empezando por la recuperación de terminales revocadas.

1. **Contratos de importación** (`POST /offline-devices/sync/commerce`, lotes firmados por el dispositivo): apertura de caja (`runly.cash-session/v1`), venta (`commerce.sale.commit`, envoltura v2 con snapshot v2), pago, movimiento de efectivo, consumo de cupo, folio emitido, cierre (`runly.cash-close/v2`), auditoría local. Los documentos (comprobante, corte) viajan como snapshot sellado para la instancia con su hash; el estado de impresión **no** viaja como estado comercial (solo, opcionalmente, como telemetría separada).
2. **Dependencias y orden**: grafo `dependsOn` (apertura -> venta -> pago/movimiento -> cierre). La instancia aplica en orden topológico; una operación cuyo padre falta queda `WAITING_DEPENDENCY`, no rechazada.
3. **Idempotencia permanente**: clave `(deviceId, opId)` y `commercialId` únicos para siempre; reenvío idéntico = misma respuesta; misma identidad con contenido distinto (hash diferente) = `CONFLICT` grave a conciliación, nunca sobrescritura.
4. **Confirmaciones y respuestas perdidas**: el dispositivo marca `ACKNOWLEDGED` solo con el acuse firmado; si la respuesta se pierde, reenvía y recibe el mismo acuse.
5. **Llegadas tardías**: ventas recibidas meses después se aceptan con su fecha local y `clockHighWater`; los cupos expirados no invalidan la venta: se registra el sobreconsumo como incidencia de existencias.
6. **Equipos revocados**: lote aceptado solo por el camino de recuperación supervisada (sección 18), marcado para conciliación; prioridad 1 de F02-E.
7. **Rechazos y conciliación**: estados `APPLIED`, `WAITING_DEPENDENCY`, `CONFLICT`, `REJECTED` (con motivo estable), visibles en el panel de terminales; el dispositivo muestra `ATTENTION` / `IN_RECONCILIATION` (ya existen los estados locales).
8. **Fuera de orden**: el orden de llegada no importa; el orden de aplicación lo da el grafo.
9. **Una impresora fallida nunca bloquea la consolidación** de una venta legítima.
10. **Pruebas**: lotes duplicados, respuestas perdidas, conflictos de contenido, ventas de meses atrás, cupos expirados, equipo revocado, conciliación supervisada, con el laboratorio integrado contra la base desechable.
11. **Fuera de F02-E**: devoluciones (F02-E2), CFDI.

## 24. Migraciones y archivos modificados

Migraciones: **servidor** `20270130000000_pos_receipt_profile` (tabla `pos_receipt_profiles`, aditiva). **Local** v6 `006_documents.sql` (`receipt_profile`, `brand_asset`, `printer_config`, `print_job` con triggers, índice `sale_by_terminal_time`); al abrir un almacén v6, `print_recover`.

Archivos (desde `9829893b0`, solo los de la fase):

- Motor compartido: `packages/local-identity/src/{receipt-layout.js, index.js, apps.js}`, `src/__tests__/receipt-layout.test.js`; `apps/local-runtime/src-tauri/src/receipt.rs`, `tests/{receipt.rs, receipt_vectors.json}`; `apps/local-runtime/scripts/make-receipt-vectors.mjs`.
- Servidor: `prisma/schema.prisma`, migración nueva; `apps/api/src/routes/pos/{pos-receipt-profile-service.js (nuevo), pos-receipt-documents.js, pos-commercial-routes.js, pos-recovery-service.js, pos-recovery-store.js}`, `routes/offline-devices.js`, `services/offline-device-service.js`; pruebas `pos-receipt-profile-postgres.test.js` (nueva), `pos-retail-phase3-postgres.test.js`; `scripts/test-pos-commercial-postgres.mjs`; `apps/api/scripts/offline-real-backend.mjs`.
- SDK y escritorio: `packages/sdk/src/domains/pos-commercial.js`; `runly.identity/screens/{ReceiptProfilePanel.jsx (nuevo), DevicesScreen.jsx}`; `runly.pos/retail/{RetailOrdersScreen.jsx, components/ReceiptDialog.jsx, components/OrderDetailDialog.jsx}`.
- Runtime: `src/{print.rs, localtime.rs, pos_docs.rs}` (nuevos), `src/store/{docs.rs, sql/006_documents.sql}` (nuevos), `src/store/{sale.rs, till.rs, mod.rs, migrations.rs}`, `src/{pos.rs, commands.rs, lib.rs}`, `Cargo.toml`, `build.rs`, `permissions/local-identity.toml`, `permissions/autogenerated/{pos_doc.toml, pos_print.toml}`; pruebas `tests/{docs.rs, print_win.rs}` (nuevas), `tests/{store.rs, till.rs}`.
- UI nativa: `ui/docs.js` (nuevo), `ui/till.js`, `ui/index.html`.
- Laboratorios: `scripts/receipt-lab.mjs` (nuevo), `scripts/till-lab.mjs`.
- Documentos: este informe y el anexo 29 del plan maestro.

Aserciones modificadas (ninguna para ocultar una regresión):

- `pos-retail-phase3-postgres.test.js`: el comprobante del servidor ya no dice "Recibo #N" como identificador principal; la aserción pasa a una expresión regular que acepta el folio de serie con el número como "Ref. anterior" (cambio de diseño pedido en §7).
- `tests/store.rs`: la migración hipotética de la prueba de versiones futuras pasa de v6 a v7 porque v6 ahora existe.
- `tests/till.rs`: la versión de esquema esperada se toma de `MIGRATIONS.last()` en lugar de un número fijo.
- `till-lab.mjs` X1: tras cerrar, la pantalla muestra el documento de corte en lugar del resumen de una línea; la comprobación busca la línea "Diferencia -10.00" del documento (sin distinguir mayúsculas y con espacios de alineación).
