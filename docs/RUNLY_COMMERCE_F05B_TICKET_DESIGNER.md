# Runly Commerce F05-B: Ticket Designer y documentos comerciales versionados

Informe de cierre de F05-B (2026-12-12). SHA inicial `84ea804f8`. Commits locales, sin push, sin despliegue, sin
migraciones en bases compartidas: CP0 `3e960405a`, CP1 `e764fc69b`, CP2 `d584a5d2a`, CP3 `f5a2fdf6f`, CP4 `f04c0529c`
(labs y seguridad) y el commit de este informe. ADR: `docs/superpowers/specs/2026-12-12-f05b-ticket-designer-design.md`.
Plan: `docs/superpowers/plans/2026-12-12-f05b-ticket-designer.md`. F05-A (Commerce Analytics) no se tocó: ni reportes,
ni consultas analíticas, ni costos históricos.

## 1. Resumen

El comprobante comercial se diseña como datos: una lista ordenada de bloques de un catálogo cerrado, con propiedades
declarativas y un conjunto cerrado de condiciones. El diseño sustituye solo el paso "modelo -> líneas" del flujo de
recibos que ya existía; instantáneas, perfil, logotipo, cola, rutas, transportes, reimpresión y estados de resultado
desconocido del Device Hub se reutilizan sin cambios. Cada versión publicada es inmutable (disparador en PostgreSQL y en
SQLite) y cada documento nuevo guarda en su instantánea con hash el diseño y la versión con que se emitió; una
reimpresión usa esa misma versión. Un equipo que no tiene esa versión imprime el formato estándar con un aviso visible y
nunca la sustituye por otra.

## 2. Arquitectura

| Capa | Responsable |
|---|---|
| Datos comerciales autorizados | La instantánea del documento (venta, devolución, corte); nunca se recalcula |
| Plantilla (borrador) | `PosReceiptTemplate` en el servidor, revisión optimista `draftRevision` |
| Versión publicada | `PosReceiptTemplateVersion`, inmutable (disparador `pos_receipt_template_version_immutable`), `sha256` del JSON canónico |
| Catálogo de bloques y condiciones | `packages/local-identity/src/receipt-template.js`, reflejado en `apps/local-runtime/src-tauri/src/receipt_template.rs` |
| Recursos | Logotipo de la empresa por hash de contenido (`brand_asset`, solo se agrega) |
| Resolución | `PosReceiptTemplateAssignment`: caja > sucursal > empresa > formato estándar (layout v1) |
| Distribución | Sincronización del perfil de recibo existente (`/offline-devices/sync/receipt-profile`); en Edge, el paquete firmado |
| Render | `layout_doc` -> líneas existentes -> GDI, ESC/POS, HTML, texto |
| Impresora, trabajo, transporte | F04-A/B sin cambios; una plantilla nunca nombra una impresora |

Paridad JS/Rust: `layoutTemplate` (JS) y `layout_blocks` (Rust) se comprueban con 188 vectores de diseño y 27 casos de
validación generados por `apps/local-runtime/scripts/make-receipt-vectors.mjs`; los 32 vectores de layout v1 no
cambiaron, y el diseño "Clásico comercial" sin tocar imprime exactamente layout v1.

## 3. Modelo de bloques

27 tipos. Protegidos y obligatorios donde aplica: tipo de documento, folio, referencia de devolución (REFUND), productos,
resumen de corte (CASH_CLOSE), impuestos, total, pagos y aviso. Libres: logotipo, nombre comercial, dirección, contacto,
RFC, sucursal, fecha y hora, caja, cajero, subtotal, separador, espacio, texto personalizado, agradecimiento,
promoción, políticas, QR y código de barras. Condiciones cerradas: siempre, con descuento, pago en efectivo, es copia,
no es copia, con logotipo; los bloques protegidos no admiten condición. Límites: 60 bloques, 160 caracteres por texto,
16 KiB por documento, nombre 80, descripción 240.

El texto personalizado se valida en el navegador, el servidor y el runtime: se rechazan caracteres de control (ESC, GS,
NUL, saltos de línea, anulaciones bidi), textos que parecen importes o etiquetas protegidas ("TOTAL $0.00", "Pagado
1,234.50", "Cambio 10") y cualquier propiedad o bloque fuera del catálogo. Una URL o unas llaves se imprimen literales:
no se descarga nada ni se sustituye ninguna variable. El contenido de QR y código de barras es una opción cerrada (folio
o identificador del documento), nunca texto libre.

## 4. Plantillas, diseños base y versiones

- Estados: borrador, publicada, archivada; las versiones anteriores quedan SUPERSEDED y siguen sirviendo a documentos y
  fijaciones. Editar una publicada edita su borrador; publicar crea la versión N+1.
- Diseños base: Clásico comercial, Moderno, Minimalista y Detallado, para SALE, REFUND y CASH_CLOSE en 58 y 80 mm
  (24 variantes, todas válidas). Una copia nunca cambia al actualizar un diseño base. Los datos de ejemplo están
  marcados ("DATOS DE DEMOSTRACION. No es un comprobante.").
- Tipos con motor: SALE, REFUND, CASH_CLOSE. Reservados sin motor (se rechazan como no disponibles): QUOTE, LAYAWAY,
  KITCHEN, LABEL, ADMIN.
- Un borrador inválido se puede guardar (para no perder trabajo) pero no publicar.
- Concurrencia: revisión optimista en borradores y en asignaciones; bloqueo por plantilla al publicar; auditoría en
  crear, editar, publicar, archivar y asignar.

## 5. Editor (administración web)

Ruta `/app/m/runly.identity/identity/receipt-designs`, enlazada desde el perfil de recibo. Lista con diseños base,
copia e importación; asignaciones por empresa, sucursal y caja con fijación de versión; editor de cuatro columnas
(biblioteca, documento, propiedades, vista previa) que en pantallas pequeñas pasa a secciones con selector. Arrastrar y
soltar con teclado (asa, espacio, flechas), subir y bajar, duplicar, eliminar, deshacer y rehacer (Ctrl+Z / Ctrl+Y),
guardar borrador, publicar con avisos de compatibilidad, archivar y exportar. Bloques protegidos sin eliminar ni
duplicar; la biblioteca los marca "ya está en el documento". El texto falsificado se rechaza en el lugar y bloquea
publicar. Componentes de `@runly/ui`, claro y oscuro.

Capturas (Chromium real, rutas reales sobre PostgreSQL desechable), en `.artifacts/f05b/` (local, no versionado):
`editor-01-list-empty`, `editor-02-editor-light`, `editor-03-forged-text-refused`, `editor-04-publish-dialog`,
`editor-05-list-assigned`, `editor-06-editor-dark`, `editor-07-escpos-58-long-copy-dark`, `editor-08-mobile-document`,
`editor-09-mobile-preview`; en la caja: `pos-hub-designs-light` y `pos-hub-designs-dark`.

## 6. Vista previa y render

La vista previa usa el mismo `layoutTemplate` que la caja sobre una venta, devolución o corte de demostración, a 58 y
80 mm, con vista gráfica (HTML en iframe aislado) y vista "Texto que recibe la impresora" (el texto que genera el
renderizador ESC/POS), nombres largos, importes grandes y original o reimpresión. En la caja, ESC/POS agrega QR, código
de barras, logotipo y doble altura solo si el perfil de la impresora los declara; el controlador de Windows imprime la
doble altura en tamaño normal. Doble altura ESC/POS corregida a `GS ! 0x01` (antes `0x11`, doble ancho y alto).

## 7. Permisos

`pos.receiptDesign.{view, create, edit, publish, assign, archive, import, export, testPrint}`, cada uno exigido en su
ruta. Los cajeros no tienen ninguno. En la caja, la prueba de diseño usa su propia capacidad `pos.receipt.designTest`
(mapeada a `pos.receiptDesign.testPrint`), verificada en Rust en cada llamada; ver la lista de diseños instalados solo
pide `pos.receipt.read`. Una página de prueba normal nunca puede nombrar un diseño.

## 8. Asignación, publicación y distribución

Flujo: borrador -> validar -> vista previa -> publicar -> asignar -> distribuir. La prueba impresa autorizada se hace en
una caja que ya tiene la versión: la forma de hacerlo antes de extenderla es asignarla primero a esa caja (alcance de
caja), imprimir la prueba desde "Diseños de comprobante" del Device Hub y después asignar a la sucursal o la empresa.
Reversión: volver a publicar o fijar una versión anterior. La asignación de diseño es independiente de la de impresora.

La caja instala las plantillas junto con el perfil, en la misma transacción: verifica hash, validador y tipo de
documento de cada entrada; una entrada mala rechaza todas y se conserva la última válida. Nunca se bloquea una venta por
falta de diseño: se usa el formato estándar.

## 9. Documentos históricos y recursos

P0 verificado en la caja real (lab T4-T8) y en `docs::template_history_is_immutable_and_distribution_is_atomic`:
venta con V1 -> publicar V2 y un logotipo nuevo -> venta con V2 -> la primera venta se reimprime con V1 y su logotipo
ORIGINAL, documento byte a byte igual -> fijar V1 -> quitar la asignación -> reiniciar: todo se reimprime como se emitió.
Las versiones se guardan en el equipo (`receipt_template_version`, inmutable) y el logotipo por hash (`brand_asset`). Un
equipo restaurado o nuevo que no recibió la versión de un documento imprime layout v1 con "Formato estandar: el diseno
original no esta en este equipo." y nunca fabrica la versión.

Recursos: el único recurso gráfico es el logotipo de la empresa por hash de contenido. No hay imágenes por plantilla.

## 10. Operación sin conexión y Edge

| Topología | Comportamiento | Evidencia |
|---|---|---|
| Autónoma | Publicación sin conexión: la caja conserva V1 y vende; al volver instala V2 de forma atómica | ticket-designer-lab T5-T6 |
| Edge permanente | El administrador crea, publica y asigna diseños en el Edge sin central (`/edge/admin/receipt-templates`, misma lógica y versiones inmutables, auditoría `edge.receipt-template.*`); las cajas los reciben del Edge | edge-permanent-lab PT1 |
| Edge híbrido | Solo lectura: la central publica; el paquete firmado lleva versiones publicadas sin contenido de borrador; el Edge rechaza crear o asignar (409, autoridad central) | edge-hybrid-pos-lab HT1, prueba unitaria del router |
| Contingencia | La venta CONFIRMED_LOCAL usa el diseño que la caja ya tiene | edge-permanent-lab PT2, edge-hybrid-pos-lab HT2 |

La matriz de autoridad del Edge habilita `documentConfig.configure` solo en Edge permanente; un Edge híbrido no la
recibe porque la delegación central solo nombra `documentConfig.read`.

## 11. Prueba impresa y Device Hub

Pestaña "Disenos de comprobante" en el Device Hub de la caja: diseño activo por tipo de documento, versiones anteriores
guardadas y "Imprimir prueba del diseno". La prueba es un trabajo TEST con datos de demostración ("PRUEBA DE DISENO. Sin
valor comercial.", folio PRUEBA) y el encabezado real de la empresa; no crea venta, folio, pago, movimiento de caja ni
de inventario, y una plantilla nunca envía pulso de cajón. Verificado con conteos de las tablas comerciales antes y
después, sin ventas y con 5 ventas, caja y folios en el equipo (T3, T3b). El diagnóstico unificado incluye la versión
activa por tipo y el número de versiones guardadas (solo identificadores y hashes, nunca el texto del diseño).

Las etiquetas conservan los contratos ZPL/TSPL de F04-D sin cambios (sección 15).

## 12. Importar y exportar

Formato `runly.receipt-template-export/v1` con solo nombre, descripción y cuerpo. Cualquier otro campo (permisos,
impresora, empresa, direcciones, credenciales, identificadores) rechaza el archivo entero; el cuerpo se valida completo;
lo importado empieza como borrador.

## 13. Labs

| Lab | Resultado | Qué cubre |
|---|---|---|
| `apps/desktop/scripts/receipt-designer-lab.mjs` (editor, Chromium) | 11/11 | Lista vacía, crear desde diseño base, texto e inspector, texto falsificado, reordenar con teclado y deshacer, bloques protegidos, publicar y asignar, oscuro y ESC/POS 58 mm, pantalla pequeña, permisos de solo lectura y cajero, sin errores de consola |
| `apps/local-runtime/scripts/ticket-designer-lab.mjs` (caja Windows, debug + release-lab) | 11/11 | T0-T9 y T3b |
| `edge-permanent-lab.mjs` (release-lab) | 23/23 con PT1 y PT2 | Edge permanente y contingencia |
| `edge-hybrid-pos-lab.mjs` (release-lab) | 26/26 con HT1 y HT2 | Edge híbrido y contingencia |
| `apps/api/scripts/verify-receipt-templates.mjs` | 10/10 | Borradores, conflicto, publicación inválida rechazada, versión inmutable por disparador, precedencia, V2 y fijación, archivo protegido, aislamiento de empresa, permisos por acción, exportación e importación, tipos reservados |
| `company-isolation-lab.mjs` (CP0) | 8/8 | Aislamiento de empresa en una instalación |

Pasos de F05-B en las cajas: 15 (autónoma T0-T9 y T3b; Edge permanente PT1-PT2; híbrido HT1-HT2; la contingencia va en
PT2 y HT2), más los 11 del editor. Impresión de laboratorio solo a "Microsoft Print to PDF" con carpeta propia, a receptores TCP
de loopback o al sumidero de laboratorio; nunca a OneNote ni a `nul:`.

## 14. Seguridad

| Ataque | Resultado | Prueba |
|---|---|---|
| Plantillas o recursos de otra empresa | 404 en leer, editar, publicar, asignar, exportar y resolver | verify S7; CP0 company-isolation-lab |
| Inyección de comandos de impresora y caracteres de control | Rechazados (TEXT_CONTROL) en JS y Rust | f05b-receipt-template-security, vectores |
| Bloques o propiedades desconocidos, variables | UNKNOWN_BLOCK / UNKNOWN_PROP; no hay motor de variables | ídem |
| Imagen o documento sobredimensionado | Logotipo validado en servidor y dispositivo (F02-D); 60 bloques, 160 caracteres, 16 KiB | ídem, docs.rs |
| Importación malformada | Rechazada entera (IMPORT_FORMAT, IMPORT_FIELDS, cuerpo validado) | ídem, verify S9 |
| URL | Un logotipo no admite URL; el texto con URL se imprime literal | ídem |
| Manipulación de importes | Importes, folio, impuestos y pagos solo de la instantánea; texto que parece importe rechazado | ídem, T4 |
| Publicar o asignar sin permiso | 403 por acción; el cajero no tiene ninguno | verify S8, editor E10 |
| Versión incompatible o tipo equivocado | TEMPLATE_DOC_MISMATCH / validación; se usa layout v1 | receipt_template.rs, docs.rs |
| Recurso histórico ausente | Layout v1 con aviso visible; nunca otra versión | docs.rs |
| Actualización incompleta o manipulada | Hash o validación fallida rechaza todas; queda la última válida | docs.rs (TEMPLATE_HASH) |
| Reimpresión no autorizada | Sin cambios respecto de F02-D (`pos.receipt.read`, copia marcada, motivo en el papel) | receipt-lab |
| Prueba de diseño sin permiso | CAPABILITY_DENIED para el cajero | T2 |

## 15. Extensión propuesta: Label Designer (solo documentado)

Las etiquetas siguen con las plantillas ZPL/TSPL cerradas de F04-D. Propuesta para una fase futura, sin implementar:
mismo patrón de datos (bloques cerrados: texto de catálogo, precio de catálogo, SKU, código de barras, QR de producto,
logotipo), versiones inmutables y asignación por impresora de etiquetas, render a ZPL/TSPL con los mismos saneamientos
de F04-D (sin comandos crudos, longitudes por campo), vista previa con el mismo generador y prueba impresa al sumidero o
a la impresora asignada. Requiere su propia especificación, catálogo y vectores; no comparte el catálogo de recibos.

## 16. Mediciones

Release-lab, diseño V2 activo, dispositivos simulados (ticket-designer-lab T9, pasada de la cadena final). Mismo método
que F04-E para que la comparación sea válida.

| Medida | n | p50 | p95 | F04-E (p50 / p95) |
|---|---|---|---|---|
| Confirmación comercial, invocación (`pos_till charge`, Rust + IPC) | 15 | 8 ms | 10 ms | 10 / 12 ms |
| Confirmación comercial completa desde la UI (Enter en el cobro hasta la venta listada) | 10 | 14 ms | 41 ms | 16 / 18 ms |
| F8 (apertura del cobro incluida) hasta "Venta confirmada" | 10 | 70 ms | 235 ms | sin referencia |
| Generación del recibo con diseño (actual V2 y venta histórica V1) | 20 | 3 ms | 4 ms | 5 / 11 ms (sin diseño) |
| Lista de diseños instalados (`pos_doc templates`) | 10 | 3 ms | 3 ms | - |
| Arranque en frío release-lab | 1 | 416 ms | - | - |
| Editor web: carga de la lista / del editor / actualización de la vista previa | 1 | 2317 / 141 / 54 ms | - | - |

Objetivo 300 ms p95: cumplido. El p95 de la confirmación desde la UI (41 ms) es mayor que el de F04-E (18 ms) con
n = 10 en una sola pasada; la mediana es igual o menor y la invocación interna no empeoró, así que no se atribuye al
diseño, pero no se demuestra lo contrario con esta muestra. El editor no se carga al iniciar el POS (ruta propia,
carga diferida); la caja solo lee la lista de diseños al abrir esa pestaña. Confirmación híbrida p95 81 ms
(edge-hybrid-pos-lab H6) frente a 91 ms en F04-E.

## 17. Regresiones (secuenciales, código final)

| Suite | Resultado |
|---|---|
| `cargo test` completo (target-pos) | 136 pasadas, 0 fallidas, 6 ignoradas |
| `packages/core` | 35/35 |
| `packages/local-identity` | 53/53 (incluye diseño, seguridad y autoridad del Edge) |
| Pruebas de scripts de lab | 11/11 |
| API: routers del Edge, RBAC granular, dispositivos sin conexión en PostgreSQL | 17/17, 0 omitidas |
| verify-receipt-templates | 10/10 |
| inventory-scan-consumer-lab | 12/12 |
| pos-lab | 57/57 |
| till-lab | 31/31 |
| receipt-lab | 21/21 |
| refund-lab | 21/21 |
| commerce-lab | 23/23 |
| https-lab | 21/21 |
| company-isolation-lab (CP0) | 8/8 |
| device-hub-lab (F04-A) | 20/20 + 1 NO EJECUTADO (spooler real sin impresora autorizada) |
| device-hub-f04b-lab | 33/33 |
| device-hub-f04b-perf-lab (release-lab) | PF1/PF2 correctos (7.4 / 8.2 / 9.1 ms p95); spooler RAW NO EJECUTADO |
| scan-engine-lab | 35/35 |
| scale-lab | 23/23 |
| display-lab | 25/25 + 1 NO EJECUTADO (monitor físico) |
| label-lab | 17/17 + 1 NO EJECUTADO (impresora de etiquetas física) |
| edge-pos-lab | 48/49: el único fallo es B3-19 (conexión WebView2 no loopback), abierto y sin cambios |
| edge-permanent-lab (release-lab) | 23/23 (pasada previa a la cadena, mismo código) |
| edge-hybrid-pos-lab (release-lab) | 26/26 (pasada previa a la cadena, mismo código) |
| device-hub-integrated-lab (F04-E) | 22/22 + 1 NO EJECUTADO |
| ticket-designer-lab | 11/11 |
| receipt-designer-lab (editor) | 11/11 |
| `pnpm --filter ./apps/desktop build:web` | correcto |
| `pnpm lint` | sin errores |
| Procesos de OneNote al terminar | 0 |

NO EJECUTADO no cuenta como aprobado. Los binarios debug y release-lab se reconstruyeron con el código final y pasaron
el preflight (esquema local 17) antes de los labs.

## 18. Riesgos y pendientes

- Ninguna impresora física certificada con diseños: ESC/POS verificado por bytes y vectores; Windows con la impresora
  virtual PDF. QR, código de barras y logotipo en papel real siguen sin evidencia física.
- REFUND y CASH_CLOSE con diseño: cubiertos por vectores, validador y pruebas Rust; el lab nativo ejerce solo ventas.
- Edge permanente: rutas de API sin pantalla en el centro de administración del Edge.
- La prueba impresa requiere que la versión ya esté en la caja (asignación de alcance caja como paso previo).
- Sin imágenes por plantilla (solo el logotipo de la empresa).
- Las migraciones (Prisma `20270216000000_pos_receipt_templates`, SQLite v17) solo se aplicaron en bases desechables.
- B3-19 / S8 siguen abiertos, sin cambios.

## 19. Dictámenes

| Ámbito | Dictamen |
|---|---|
| Aislamiento de empresa (CP0) | APTO |
| Editor | APTO CON CONDICIONES (sin pantalla en el Edge permanente; QA manual en tableta pendiente) |
| Plantillas y diseños base | APTO |
| Versiones e historial | APTO |
| Impresión | APTO CON CONDICIONES (sin certificación física) |
| Operación sin conexión | APTO |
| Edge | APTO CON CONDICIONES (permanente sin pantalla; híbrido solo lectura, como se diseñó) |
| Seguridad | APTO |
| Rendimiento | APTO CON CONDICIONES (objetivo cumplido; p95 de UI 41 ms frente a 18 ms de F04-E con muestra pequeña) |
| Cierre de F05-B | APTO CON CONDICIONES |
| Piloto y producción | NO APTO |

F05-C no se inicia sin autorización explícita.
