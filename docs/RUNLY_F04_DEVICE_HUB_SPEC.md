# F04 - Device Hub: especificación breve (no implementada)

Estado: propuesta para aprobación. Redactada al cierre de F03-E (2026-12-10). F03-E **no** implementa nada de esta
especificación; F04 empieza solo cuando el propietario lo autorice.

## 1. Objetivo

Un único punto, dentro del runtime nativo de la caja (Rust/Tauri), que habla con el hardware de punto de venta mediante
comandos tipados: impresoras de tickets, cajón de dinero, lectores de código de barras, básculas y pantallas de cliente.
La interfaz web nunca habla con el hardware directamente y nunca recibe rutas, puertos ni controladores arbitrarios.

## 2. Alcance

| Subfase | Contenido |
| --- | --- |
| F04a | Windows: impresión ESC/POS por USB (controlador genérico/RAW), red (TCP 9100) y serie; apertura de cajón por pulso de la impresora; lectores en modo teclado (HID) con detección de ráfaga; perfiles de papel de 58 y 80 mm; prueba de impresión y diagnóstico. |
| F04b | Básculas por serie (protocolos de peso estable), pantalla de cliente (segunda ventana o VFD por serie), Android (solo si F08 lo aprueba). |

Fuera de alcance: lectores de tarjeta y terminales de pago (exigen certificación del adquirente), impresión fiscal,
controladores propietarios con SDK cerrado, y cualquier cambio en el Edge: el Device Hub es local a cada caja.

## 3. Contratos

- Comandos tipados (Tauri): `device_list`, `device_assign(role, deviceRef)`, `device_test(role)`,
  `print_document(documentId, copies)`, `drawer_open(reason)`, `scale_read()`, `customer_display(state)`.
- Roles lógicos por caja: `receipt_printer`, `kitchen_printer`, `drawer`, `scanner`, `scale`, `customer_display`.
  La configuración guarda el rol y la referencia estable del dispositivo, nunca una ruta enviada por la interfaz.
- `print_document` solo imprime documentos ya emitidos y firmados por el motor de comprobantes (F02-D); el Device Hub
  renderiza, no decide contenido. Cada impresión queda en el diario local con su resultado.
- `drawer_open` exige sesión de caja abierta y motivo; las aperturas sin venta se auditan y se sincronizan como evento.
- Errores normalizados: `DEVICE_NOT_ASSIGNED`, `DEVICE_OFFLINE`, `PAPER_OUT`, `COVER_OPEN`, `TIMEOUT`, `UNSUPPORTED`.

## 4. Seguridad

- Lista cerrada de transportes (USB RAW, TCP 9100 solo hacia direcciones de la LAN configuradas, serie). Sin URL ni
  comandos de sistema provenientes de la interfaz.
- Los bytes ESC/POS se generan en Rust a partir del documento; no se aceptan secuencias crudas de la interfaz.
- La impresión de red no sale de la LAN (mismo criterio de proxy denegado de los laboratorios F03).

## 5. Pruebas

- Unitarias de render ESC/POS (golden files por ancho de papel y juego de caracteres).
- Laboratorio con impresora virtual (servidor TCP 9100 propio que registra bytes) y puerto serie virtual.
- Certificación física: lista de modelos objetivo (Epson TM-T20/T88, Xprinter 58/80, Star TSP100 en modo ESC/POS),
  lector HID genérico, una báscula serie. Sin equipo físico no se declara compatible ningún modelo.

## 6. Criterios de aceptación

Impresión de venta, devolución y corte en 58/80 mm sin pérdida ni duplicado ante corte de papel o reinicio; cajón solo
con sesión abierta; lector que no inyecta texto en campos ajenos; diagnóstico exportable sin datos de ventas.

## 7. Riesgos

Variedad de controladores Windows; impresoras USB que solo exponen controlador propietario; codificación de caracteres
(acentos) por modelo; básculas con protocolos no documentados. Mitigación: perfiles por modelo y certificación física.
