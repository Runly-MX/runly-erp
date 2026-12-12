# F04-D - Básculas, pantalla del cliente e impresión profesional de etiquetas (Device Hub)

Fecha de cierre: 2026-12-11. SHA inicial: `33959b569`. SHA final de código: `367a44728`. Todo local: sin push, sin PR, sin despliegue, sin publicación, sin migraciones a bases compartidas (la migración 16 es del SQLite local del runtime), sin controladores, sin cambios globales de Windows, sin selección automática de impresoras, sin impresiones hacia OneNote, sin limpieza masiva de TEMP y sin hardware no autorizado. Producción, piloto y certificación física siguen **NO APTO**.

Coordinación: al iniciar, el árbol solo tenía un cambio ajeno (`.artifacts/bump-f04/netlab.json` borrado por otra sesión), que no se tocó ni se incluyó en ningún commit. No se encontró trabajo de F05-A en el árbol, en `docs/` ni en el plan maestro (último anexo: 42, higiene de laboratorios); la migración local 16 y el anexo 43 se tomaron tras comprobarlo.

## Commits

| Commit | Contenido |
|---|---|
| `3b902b0b0` | CP0: corrección del ensamblador de teclado (lectura truncada tras una pausa apenas mayor a `maxGapMs`), lab del consumidor de Inventario sobre la pantalla real, marcadores de propiedad de labs y auditoría de TEMP en modo simulación |
| `b51ab5e06` | CP1: básculas por serie (MT-SICS nivel 0), migración local 16, evento `runly.weight-event/v1`, sección "Basculas", simulador y `scale-lab` |
| `28d4cec92` | CP2: pantalla del cliente como segunda ventana nativa, proyección cerrada `runly.customer-display/v1`, sección "Pantalla del cliente" y `display-lab` |
| `794ec3b5b` | CP3: etiquetas ZPL y TSPL sobre la cola persistente, seis plantillas, sección "Etiquetas" y `label-lab` |
| `367a44728` | CP4: organización del Device Hub y limpieza de la carpeta propia de la prueba de actualización |
| (este commit) | Informe y anexo 43 del plan maestro |

## 1. Dictámenes

| Ámbito | Dictamen | Base |
|---|---|---|
| Higiene de labs y TEMP (CP0) | APTO | Destinos de impresión controlados, 0 procesos de OneNote nuevos, marcadores de propiedad, auditoría de TEMP solo lectura por defecto |
| Básculas: interfaz y protocolo MT-SICS | APTO CON CONDICIONES | Parser estricto, decimales exactos, errores y estados probados en Rust y en el binario real contra un simulador controlado (25/25). Ninguna báscula física |
| Básculas: venta por peso | NO APTO (bloqueada a propósito) | El POS local solo maneja cantidades enteras; una lectura nunca entra a una venta. Migraciones necesarias en la sección 3.7 |
| Pantalla del cliente | APTO CON CONDICIONES | Ventana nativa real sin capacidades, proyección cerrada desde Rust, ciclo de vida completo (27/27). Segundo monitor **simulado**; ningún monitor físico secundario declarado como probado |
| Etiquetas: generadores ZPL/TSPL y saneamiento | APTO CON CONDICIONES | Contrato verificado por pruebas y en el binario real contra receptor TCP y sumidero RAW (18/18). Ninguna impresora de etiquetas física; ningún código impreso escaneado |
| Etiquetas: cola, reenvíos y autorización | APTO | Reutiliza la cola persistente de F04-B: UNKNOWN nunca repite un lote, reenvío con supervisor, solicitud inmutable (lab Q1-Q3, Z1) |
| Organización del Device Hub | APTO | Ocho pestañas: dispositivos, actividad y diagnóstico; sin duplicar el Hub |
| Rendimiento | APTO CON CONDICIONES | Confirmación comercial en release-lab p95 6.2 / 6.3 / 8.4 ms (objetivo 300 ms); pantalla del cliente medida solo en debug; ningún tiempo de hardware físico |
| Hardware físico (básculas, monitores secundarios, impresoras de etiquetas) | NO APTO | Sin evidencia física |
| Cierre de F04-D | APTO CON CONDICIONES | Todo el recorrido con evidencia simulada o controlada en el binario Windows real |
| Piloto y producción | NO APTO | Sin evidencia física; B3-19/S8 sigue abierto |

## 2. CP0: higiene y diagnóstico de TEMP

- **OneNote.** Se mantienen las correcciones del informe de higiene (`docs/RUNLY_LAB_HYGIENE_PRINT_DESTINATION_SAFETY.md`): ningún lab imprime en el puerto `nul:`; el RAW de laboratorio va al sumidero `Runly Lab RAW sink`; el spooler real solo con `RUNLY_LAB_SPOOLER_PRINTER` autorizado. Los labs nuevos (`scale-lab`, `display-lab`, `label-lab`) comprueban que no se abrió ningún proceso de OneNote.
- **Marcadores de propiedad.** `apps/local-runtime/scripts/lab-owner.mjs`: `claimLabRoot` escribe `.runly-lab-owner` (dueño, propósito, pid, caducidad) y `releaseLabRoot` solo borra la carpeta si el marcador es del mismo proceso o dueño (y `LAB_KEEP` no está definido). Los tres labs de F04-D lo usan; al terminar no quedó ninguna carpeta suya en TEMP.
- **Auditoría de TEMP** (`lab-temp-audit.mjs`, simulación por defecto, `--execute` y `--include-legacy` explícitos). Clasifica por patrones derivados del código (107), marcadores, pid vivo y antigüedad; los enlaces son siempre UNKNOWN. Diagnóstico al iniciar F04-D, **sin borrar nada**:

| Clase | Carpetas | Tamaño |
|---|---|---|
| Total `runly-*` | 4508 | 2431 MB |
| LEGACY (más de 24 h, pid muerto, patrón conocido) | 3613 | 1747 MB |
| RECENT (menos de 24 h) | 746 | 411 MB |
| UNKNOWN (sin patrón conocido o enlace) | 141 | 267 MB |
| PROTECTED (`*-shots`, citadas en docs) | 8 | 5 MB |
| MARKED (con marcador) | 0 | 0 MB |

  Prefijos más grandes: `runly-f02c-day10k` 360 MB, `runly-webnew` y `runly-weblatest` 117 MB cada uno, `runly-store-bench100000` 98 MB. Recuperable de forma segura: 0 con solo marcadores; 3613 carpetas / 1747 MB con `--include-legacy`, que queda a decisión del dueño (no se ejecutó).
- **Consumidor de Inventario.** `apps/desktop/scripts/inventory-scan-consumer-lab.mjs` empaqueta el `ScanSearchField.jsx` real con el motor y `@runly/ui`: foco, pérdida de foco, cambio de pantalla y de empresa, sin suscripciones duplicadas, 3/3 corridas.
- **Umbral de 35 ms.** Con velocidades medidas (no nominales) el lab encontró un defecto real: una ráfaga que empezaba justo después de otra tecla (una pausa algo mayor a `maxGapMs`) entregaba un código truncado (`KU25X1` por `SKU25X1`). Corregido en `packages/core/src/scan/keyboard.js` (una ráfaga "pegada" a una tecla anterior no se infiere como lectura); el umbral de 35 ms se mantiene. Bluetooth no se declara compatible por esto.

## 3. Básculas (CP1)

### 3.1 Protocolo y alcance

Un protocolo documentado: **Mettler Toledo MT-SICS nivel 0** por puerto serie (RS-232 o USB con puerto COM virtual). Solo cuatro comandos fijos, sin ruta para comandos arbitrarios: `S` (peso estable), `SI` (peso inmediato), `TA` (consultar tara) y `T` (tarar). Respuestas aceptadas, estrictas por comando: `S S <valor> <unidad>` (estable), `S D <valor> <unidad>` (dinámico, solo a `SI`), `S I` (ocupada), `S +` / `S -` (sobrecarga / bajo rango), `TA A <valor> <unidad>`, `T S <valor> <unidad>`, errores `ES`, `ET`, `EL`; terminador CR LF. Las respuestas `S +` y `S -` no aparecieron en todas las fuentes revisadas: se tratan como sobrecarga/bajo rango y nunca como peso.

Otras básculas (protocolos continuos, Toledo 8217, CAS, Torrey) necesitan su propio adaptador documentado: no se infiere ningún formato.

### 3.2 Interfaz común y configuración

`apps/local-runtime/src-tauri/src/scale.rs`. Configuración validada en Rust: puerto (solo los COM que Windows lista; en labs, `LABSCALE1/2`), velocidad (1200 a 115200), bits de datos 7/8, paridad N/E/O, bits de parada 1/2, espera 200 a 5000 ms, unidad configurada (kg, g, lb, oz), leer tara sí/no. El puerto se abre por intercambio, se purga la entrada antigua antes de cada comando y se cierra al terminar.

### 3.3 Evento `runly.weight-event/v1`

Campos: `readingId`, `seq`, `deviceId`, `protocol`, `at`, `validUntil` (3 s), `context` (`PREVIEW` o `TEST`, nunca `SALE`), `simulated` y `evidence` (`SIMULATED` o `DEVICE_REPORTED`), `expectedUnit`, `unit`, `net` + `netSource: SCALE`, `tare` + `tareSource: SCALE`, `gross` + `grossSource: RUNLY` (neto + tara, solo en la misma unidad), `stability` + `stabilitySource: HARDWARE`, `status`, `error`, `usable` (solo OK y estable), `saleable: false` y `saleBlockedReason: FRACTIONAL_QUANTITY_NOT_SUPPORTED`.

Valores reportados por la báscula y calculados por Runly quedan separados por su campo `*Source`. Los pesos son decimales exactos (entero x 10^6), nunca flotantes; un número con coma, exponente, más de 9 enteros o 6 decimales, sin unidad o con unidad desconocida no es un peso.

### 3.4 Estados y errores

`OK`, `ZERO`, `NEGATIVE`, `OVERLOAD`, `UNDERLOAD`, `BUSY`, `UNIT_MISMATCH` (otra unidad: se muestra tal cual, nunca se convierte), `UNIT_UNKNOWN`, `TIMEOUT`, `DISCONNECTED`, `MALFORMED` (incluye `SCALE_PARTIAL`: respuesta sin terminador) y `DEVICE_ERROR`. Una lectura vencida se marca `stale` y deja de ser utilizable; tras reiniciar no se presenta ninguna lectura anterior.

### 3.5 Tara

Solo el comando documentado `T`. Si la báscula responde ocupada o rechaza, se informa (`BUSY`, `REFUSED_BY_SCALE`) y no se supone. Requiere `printer.manage` y queda auditada (`scale-manage`).

### 3.6 Device Hub "Basculas"

Asistente (puerto, protocolo, serie, espera, unidad, tara), lectura de prueba con la respuesta cruda, tarar, editar, quitar. Cada lectura dice si es SIMULADA o del dispositivo, de dónde sale cada valor y que la venta por peso no está habilitada. "Sin certificacion fisica" siempre visible.

### 3.7 Venta fraccionada: bloqueada, migraciones necesarias

El POS local maneja cantidades enteras; no se modificó Commerce. Para habilitar la venta por peso haría falta, como fase propia:

- SQLite local: `cart_reserve.qty`, `stock_consumption.qty`, `refund_line.qty`/`sold_qty` y `local_sim.qty` (001) son `INTEGER > 0`; el cuerpo del carrito guarda `qty` como entero (`cart_set_qty`, `recalc`). Requiere una migración a decimal escalado (por ejemplo milésimas) con triggers de inmutabilidad y de devolución reescritos.
- Rust: `money::line_totals` ya admite 3 decimales; `cart_add`/`cart_set_qty`, `charge_confirm`, recibo, devoluciones parciales y la suma de disponibilidad necesitan cantidades decimales y redondeo definido por línea.
- Contrato offline y sincronización comercial: las cantidades del contrato del dispositivo son enteras; requiere versión nueva del contrato.
- Central: `PosOrderLine.quantity` y `PosRefundLine.quantity` ya son `Decimal(12,3)`, pero `CatalogStockBalance.quantity` es `Int`.
- Producto: unidad de venta por artículo (pieza / kg), códigos de peso variable GS1 (prefijos 02 y 20-29), precio por unidad de peso y política de tara.

Hasta entonces: una lectura nunca confirma ni agrega nada a una venta (lab Z2: ninguna venta, pago, stock, caja, folio, trabajo de impresión ni reserva).

### 3.8 Evidencia

`scale-lab.mjs` en el binario debug real contra `scale-sim.mjs` (simulador MT-SICS en loopback, mismo intercambio que un COM): 25/25. Fragmentos reensamblados (R6), nueve respuestas malformadas (R7), parcial, silencio, enlace cortado y error de báscula dentro de la espera (R8), tara y tara rechazada (T1), solo `SI`, `T` y `TA` llegaron a la báscula (T2), caducidad (X1/X2), simulador caído (X3), permisos (P1/P2), reinicio, integridad y auditoría (Z1-Z3). Pruebas Rust: decimales, respuestas MT-SICS, opciones y evento.

## 4. Pantalla del cliente (CP2)

### 4.1 Arquitectura

`apps/local-runtime/src-tauri/src/display.rs`. Una ventana nativa `customer` por terminal, en el monitor elegido explícitamente en el Hub, en pantalla completa o en ventana; nunca dos (se reutiliza y se reposiciona al cambiar de monitor o de modo). Funciona con un solo monitor en modo ventana.

Aislamiento: la ventana no tiene ninguna capacidad (`capabilities/local.json` solo lista `main`; `guard()` exige además la etiqueta `main`). Carga solo `customer.html` empaquetado y no puede navegar a otra URL. No llama al runtime: Rust le empuja el contenido con `eval` y lo repite al terminar de cargar. En el lab, `pos_print`, `pos_cart`, `identity_status` y el plugin de ventana fueron rechazados desde esa ventana, y una navegación a un sitio remoto no salió de `customer.html` (O2).

### 4.2 Proyección cerrada `runly.customer-display/v1`

Rust la construye con el resultado de las llamadas de carrito y cobro que acaba de autorizar (no con datos de la página): nombre, variante, cantidad, precio unitario, descuento por línea, subtotal, descuentos, impuestos, total, moneda, efectivo recibido y cambio. Nunca llegan SKU, costo, margen, operador, autorizaciones, PIN ni datos de otros módulos (prueba Rust y lab F2).

Fases: `WELCOME`, `CART` (en preparación), `REVIEW` (preparado), `PENDING` (cobro iniciado), `PROCESSING` (venta enviada sin confirmar, por ejemplo `PENDING_EDGE`), `CONFIRMED` (solo `CONFIRMED_LOCAL` o `CONFIRMED_EDGE`), cobro rechazado o abandonado (vuelve al carrito con aviso) y `TEST`. Política de bienvenida configurable tras cada venta confirmada (3 a 60 s).

### 4.3 Ciclo de vida

Apertura automática tras el inicio de sesión (respeta un cierre del operador); cierre de sesión o cambio de operador limpian a bienvenida; reconexión muestra el carrito actual; un monitor desconectado cierra la ventana en vez de moverla a la pantalla del operador y la reapertura se rechaza mientras falte; el aprovisionamiento (otra empresa o terminal) la cierra y olvida todo; la ventana muere con la del POS (también evita que el proceso siga vivo).

### 4.4 Evidencia

`display-lab.mjs` en el binario debug real: 27/27 y un paso declarado NO EJECUTADO. El equipo tiene tres monitores físicos, pero todas las pruebas se hicieron sobre `LAB-MONITOR-2`, un monitor **simulado** solo de laboratorio (`RUNLY_LR_DISPLAY_SIM_FILE`, colocado sobre el principal); su desconexión se simuló editando ese archivo. NO EJECUTADO: segundo monitor físico, ventas en contingencia de Edge con la pantalla, cierre de la ventana del POS por el usuario (cubierto en código).

## 5. Etiquetas (CP3)

### 5.1 Separación de conceptos

`apps/local-runtime/src-tauri/src/label.rs`: documento (plantilla + campos tipados, esquema cerrado), plantilla (diseño en milímetros, en código), perfil, generador, transporte (los de F04-B) y trabajo (cola persistente de F04-B). La solicitud se congela en `label_request` (inmutable, nunca se borra) y genera **un** trabajo `LABEL` en `print_job`; los bytes se generan y se calcula su huella al reclamar el trabajo, como un recibo RAW.

### 5.2 Plantillas de referencia

| Plantilla | Datos | Fuente |
|---|---|---|
| Producto con precio | nombre, precio, moneda, SKU | catálogo local por código |
| Producto con código de barras | nombre, precio, EAN-13 o Code 128 | catálogo local por código |
| Inventario con SKU | nombre, SKU, Code 128 del SKU | catálogo local por código |
| Activo con número de activo | número de activo (texto y QR), descripción | capturados |
| Equipo con número de serie | equipo, serie (texto y Code 128) | capturados |
| Logística simple | destino, referencia, código de envío, línea | capturados |

En las plantillas de producto la página no puede fijar nombre, SKU ni precio: los envía el catálogo local (lab T2). Logotipo: no soportado en esta fase (sin ruta de imágenes, por seguridad y tamaño). Rotación: solo normal o invertida de toda la etiqueta; 90/270 por elemento quedan para F04-E.

### 5.3 Generadores y saneamiento

Fuentes: Zebra ZPL II Programming Guide y TSC TSPL/TSPL2 Programming Manual.

- ZPL: `^XA`, `^CI28` (UTF-8), `^PW`, `^LL`, `^LH`, `^PO`, `^FO`, `^A0`, `^BY`, `^BC`, `^BE`, `^BQ`, `^GB`, `^PQ`, `^XZ`. Todo dato pasa por `^FH` con escape hexadecimal de cada byte fuera de `[A-Za-z0-9 .,-/:#()+$]`, así `^`, `~` y `_` nunca llegan crudos.
- TSPL: `SIZE`, `GAP`, `DIRECTION`, `REFERENCE`, `CODEPAGE 1252`, `CLS`, `TEXT`, `BARCODE`, `QRCODE`, `BAR`, `PRINT`. Cadenas entre comillas en página de códigos 1252; una comilla se convierte en apóstrofo y lo no representable en `?`, y la vista previa informa cuántos caracteres se reemplazaron.
- Rechazados: caracteres de control y saltos de línea, textos más largos que su límite, Code 128 fuera de ASCII imprimible o con comillas, EAN-13 con dígito verificador erróneo, Code 128 más ancho que la etiqueta, plantillas fuera del conjunto cerrado.
- No se genera ningún comando que cambie la configuración guardada (`^JU`, `~JS`, `SET`, oscuridad, velocidad). Riesgo documentado: algunas impresoras TSPL conservan `SIZE` y `GAP` como valores actuales hasta el siguiente trabajo.
- Límites: 1 a 500 etiquetas por solicitud (más de 50 requieren supervisor), 64 KiB por trabajo, documento de hasta 64 KiB.

### 5.4 Perfiles: declarado frente a verificado

Perfil: ZPL o TSPL, 203 o 300 dpi, ancho 20-110 mm, alto 10-200 mm, separación, margen, orientación y capacidades declaradas por el fabricante (Code 128, EAN-13, QR). "Verificada" solo cuando una persona con `printer.manage` confirma haber visto la etiqueta de prueba (evidencia `PERSON_SAW_TEST_LABEL`, auditada); cualquier cambio de perfil borra esa evidencia (lab C1).

### 5.5 Flujo POS/Inventario y cola

Producto o datos, plantilla, impresora, cantidad, vista previa (dibujo aproximado en mm más los comandos generados), envío por la acción `print` de F04-B y resultado. Reglas de F04-B intactas: un trabajo UNKNOWN nunca se repite solo ni se reenvía sin resolver; declararlo no impreso requiere supervisor; el reenvío es un trabajo nuevo enlazado y solo uno (lab Q1-Q3). Una impresora de Windows para etiquetas debe ser real y no virtual (OneNote, PDF, XPS y Fax rechazadas); en labs se acepta además el sumidero controlado. Ningún cambio en stock, ventas o folios (lab Z1).

### 5.6 Evidencia

Pruebas Rust: seis plantillas en ZPL y TSPL a 203 y 300 dpi, datos que parecen comandos, Unicode, límites y perfiles. `label-lab.mjs` en el binario debug real: 18/18 contra un receptor TCP en loopback (ruta LAN) y el sumidero RAW (ruta de Windows) y un paso declarado NO EJECUTADO: impresora Zebra/TSC física, escaneo de los códigos impresos, impresora de etiquetas Bluetooth.

## 6. Organización del Device Hub

Una sola sección "Dispositivos de la caja", sin duplicados: Impresoras (tickets), Cajón de dinero, Lectores, Básculas, Pantalla del cliente, Etiquetas, Trabajos e incidencias (actividad) y Diagnóstico. Los trabajos de etiquetas aparecen en la actividad como "Etiquetas" con las mismas acciones de resolución.

## 7. Permisos (decididos en Rust en cada llamada)

| Acción | Capacidad |
|---|---|
| Leer peso, ver dispositivos, ver estado o abrir/cerrar la pantalla del cliente, vista previa y solicitud de hasta 50 etiquetas | `receipt.read` |
| Más de 50 etiquetas en una solicitud | supervisor (`device.recover`) |
| Configurar básculas, impresoras de etiquetas y pantalla; listar puertos y monitores; probar o tarar la báscula; proyección de prueba; confirmar capacidades | `printer.manage` (auditado) |
| Resolver un trabajo UNKNOWN o declararlo no impreso | supervisor (reglas F04-B) |

## 8. Migración local 16

`016_peripherals.sql` reconstruye `device` (tipos `SCALE`, `LABEL_PRINTER`, `DISPLAY`, transportes `SERIAL` y `NATIVE_WINDOW`, `options` JSON acotado) y `print_job` (tipo `LABEL`, `label_qty` reservado), y crea `label_request` inmutable. Pruebas de actualización desde v12, v13 y v15 con datos reales: no se pierde ninguna venta, devolución, movimiento, folio, trabajo (UNKNOWN sigue UNKNOWN) ni configuración, y los periféricos nuevos funcionan encima.

## 9. Laboratorios (binario Windows real)

| Lab | Resultado | Evidencia |
|---|---|---|
| `scale-lab.mjs` | 25/25 | Simulador MT-SICS controlado |
| `display-lab.mjs` | 27/27 + 1 NO EJECUTADO | Ventana nativa real; segundo monitor simulado |
| `label-lab.mjs` | 18/18 + 1 NO EJECUTADO | Receptor TCP en loopback y sumidero RAW |

Defectos que encontraron los labs antes de cerrar: ninguno de producto en los labs nuevos; dos aserciones mal planteadas (una carrera de re-render del propio lab y un formato de rechazo) se corrigieron en el lab, no en el producto. En CP0, la lectura truncada del ensamblador de teclado (sección 2).

## 10. Rendimiento (release-lab)

Binario `target-pos-lab/release` recompilado con el código final, mismo equipo de desarrollo, sin red tras aprovisionar.

| Medida | n | p50 | p95 | Fuente |
|---|---|---|---|---|
| Confirmación comercial sin impresión | 40 | 5.3 ms | 6.2 ms | `device-hub-f04b-perf-lab` PF1 |
| Confirmación con impresión AUTO RAW (sumidero) | 40 | 5.4 ms | 6.3 ms | PF1 |
| Confirmación con impresión AUTO LAN + intención de cajón | 40 | 6.6 ms | 8.4 ms | PF1 |
| Reclamar, generar y enviar por TCP (fuera de la confirmación) | 30 | 19 ms | 29.9 ms | PF1 |
| Confirmación de cobro (till-lab, release-lab) | 30 | 6.4 ms | 10.1 ms | till-lab |
| Carrito a pantalla del cliente (invocación + empuje de Rust + dibujo), **debug** | 10 | 11 ms | 15 ms | display-lab |

Objetivo de 300 ms p95 en la confirmación comercial: cumplido con amplio margen. Límites: el lab de rendimiento no configura pantalla del cliente; con pantalla configurada cada acción de carrito y cobro hace además una consulta local al registro y un `eval`, medidos solo en debug (fila final). Ninguna medida es de báscula, monitor o impresora de etiquetas físicos; el spooler RAW real quedó NO EJECUTADO (sin impresora de laboratorio autorizada).

## 11. Regresiones (secuenciales, código final)

| Suite | Resultado |
|---|---|
| `cargo test` completo (target-pos) | 126 pasadas, 0 fallidas (incluye 4 de básculas, 1 de pantalla, 3 de etiquetas y la actualización desde v15) |
| `packages/core` | 35/35 |
| `packages/local-identity` (contrato Device Hub del SDK) | 45/45; SDK sin cambios |
| Escritorio `scanEngine.test.js` | 1/1 |
| Pruebas de scripts de lab (`lab-print-targets`, `lab-temp-audit`) | 7/7 |
| pos-lab | 57/57 |
| till-lab | 31/31 |
| receipt-lab | 21/21 |
| refund-lab | 21/21 |
| https-lab | 21/21 |
| edge-pos-lab | 48/49: el único fallo es B3-19 (abierto, igual que en F04-B y F04-C) |
| edge-hybrid-pos-lab | 18/18 |
| device-hub-lab (F04-A) | 20/20 + 1 NO EJECUTADO (spooler real sin impresora autorizada) |
| device-hub-f04b-lab | 33/33 |
| device-hub-f04b-perf-lab | PF1/PF2 correctos en release-lab; spooler RAW NO EJECUTADO |
| scan-engine-lab (F04-C) | 35/35 |
| scale-lab / display-lab / label-lab | 25/25, 27/27 + 1 NO EJECUTADO, 18/18 + 1 NO EJECUTADO |
| `pnpm --filter ./apps/desktop build:web` | correcto |
| `pnpm lint` | sin errores |

Incidencia durante las regresiones (no es defecto de F04-D): la primera pasada de till, receipt y refund abortó en su fase release-lab porque `target-pos-lab/release` era anterior a F04-D y abría datos de esquema 16 escritos por el debug. Tras recompilar release-lab con el código final, las tres pasaron completas. Permisos: sin cambios en las capacidades existentes; las nuevas acciones se probaron con cajero y supervisor en los tres labs nuevos.

## 12. OneNote y limpieza

- Procesos `ONENOTE.EXE`: 0 antes y 0 después de cada tanda de regresiones y de cada lab nuevo (comprobación con `tasklist` dentro de los labs y en el ejecutor). Ningún trabajo fue a la impresora del puerto `nul:` ni a la predeterminada; el RAW de Windows de los labs fue solo al sumidero.
- Limpieza: los tres labs nuevos usan marcadores de propiedad y no dejaron carpetas. Las pruebas Rust de actualización dejaban una carpeta por corrida en TEMP (comportamiento previo, F04-B); ahora la prueba borra la suya al terminar. Las 28 carpetas `runly-f04b-up-*` ya existentes y el resto del diagnóstico de TEMP (sección 2) no se borraron: no tienen marcador y su limpieza queda a decisión del dueño con `lab-temp-audit.mjs --include-legacy --execute`.

## 13. Matriz de compatibilidad

| Dispositivo | Estado | Evidencia |
|---|---|---|
| Báscula MT-SICS nivel 0 por COM (RS-232 / USB-serie) | Implementada | Simulador controlado; ninguna báscula física |
| Básculas con salida continua u otros protocolos | No implementadas | - |
| Bluetooth para básculas | No declarado | - |
| Pantalla del cliente en un monitor | Implementada (modo ventana) | Ventana nativa real |
| Pantalla del cliente en segundo monitor | Implementada | Solo monitor simulado |
| Impresora de etiquetas ZPL por LAN | Implementada | Receptor TCP controlado |
| Impresora de etiquetas TSPL por spooler de Windows | Implementada | Sumidero RAW de laboratorio |
| Impresora de etiquetas por Bluetooth COM | Implementada (transporte F04-B) | Sin prueba propia |
| EPL, DPL, ESC/POS de etiquetas | No implementados | - |
| Ningún modelo de báscula, monitor o impresora de etiquetas | Certificado | - |

## 14. Riesgos residuales

- MT-SICS: respuestas `S +` y `S -` no confirmadas en todas las fuentes; básculas que solo transmiten en continuo no responden a comandos.
- La venta por peso sigue bloqueada; una integración apresurada en Commerce rompería los triggers de inmutabilidad y devolución (sección 3.7).
- Pantalla del cliente: el comportamiento con un segundo monitor físico (DPI distinto, conexión en caliente) no está medido; la pérdida de monitor se detecta en la siguiente actualización o apertura, no por evento del sistema.
- Etiquetas: el dibujo de la vista previa es aproximado; las fuentes, el ancho real de los códigos y el QR dependen de la impresora; algunas TSPL conservan `SIZE`/`GAP`.
- `commands.rs` tiene 800 líneas: es el siguiente candidato a dividir.
- B3-19/S8 (tráfico WebView2) sigue abierto y fuera de F04-D.

## 15. Propuesta F04-E (no iniciada)

- Venta por peso como fase propia: cantidades decimales en el SQLite local, el contrato offline y Commerce; unidad de venta por artículo; códigos GS1 de peso variable; recibos y devoluciones parciales por peso.
- Certificación física con hardware autorizado por el dueño: una báscula MT-SICS, un segundo monitor y una impresora ZPL y otra TSPL, con escaneo de los códigos impresos.
- Etiquetas: logotipo monocromo acotado, rotación por elemento, más plantillas y diseñador acotado; impresión de etiquetas desde Inventario web por el runtime local.
- Pantalla del cliente: promociones o mensajes aprobados por el administrador, detección de cambios de monitor por evento del sistema.
- Dividir `commands.rs` (acciones de dispositivos en su propio módulo).
