# Matriz central de compatibilidad del Device Hub

Estado al cierre de F04-E (2026-12-12). Sustituye a las matrices parciales de F04-A a F04-D, que siguen como historia.

Niveles, siempre separados:

- **Implementado**: existe el código y la ruta en el binario.
- **Verificado por software**: pruebas unitarias o de protocolo y lab en el binario Windows real contra un simulador, un receptor controlado o un sumidero.
- **Probado con hardware**: un dispositivo físico real produjo el resultado. En F04 ninguno.
- **Certificado para un modelo**: un modelo concreto pasó la lista de `CERTIFICACION_FISICA_CHECKLIST.md`. En F04 ninguno.

Ninguna fila es "APTO físico": la simulación nunca lo concede.

| Dispositivo | Protocolo | Transporte | SO | Adaptador | Perfil | Prueba unitaria | Prueba de protocolo | Transporte real / simulado | UI | Hardware físico | Limitaciones | Dictamen |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Impresora térmica de tickets (Windows) | ESC/POS RAW | Spooler de Windows | Windows 10/11 | `ESCPOS_RAW` | generic-58 / generic-80 | Sí | Sí (bytes de vectores) | Sumidero RAW de laboratorio; spooler real NO EJECUTADO | Sí | No | Requiere impresora elegida por nombre; virtuales rechazadas | Verificado por software |
| Impresora de tickets (Windows, cualquier impresora) | GDI | Spooler de Windows | Windows 10/11 | `WINDOWS_GDI` | por papel | Sí | n/a | Spooler real NO EJECUTADO desde la corrección de higiene (sin impresora de laboratorio autorizada) | Sí | No | Sin corte ni cajón | Implementado; verificación de spooler pendiente |
| Impresora térmica LAN | ESC/POS | TCP 9100-9109, direcciones privadas | Windows | `ESCPOS_TCP` | generic-58 / generic-80 | Sí | Sí | Receptor TCP en loopback, fallos inyectados | Sí | No | RAW TCP sin cifrado ni autenticación del equipo | Verificado por software |
| Impresora térmica Bluetooth Classic | ESC/POS | COM virtual (SPP) | Windows | `ESCPOS_COM` | generic-58 | Sí | Sí | COM simulado | Sí | No | Emparejamiento fuera de Runly | Verificado por software |
| Impresora Bluetooth LE | - | - | - | - | - | - | - | - | - | - | No soportado | No implementado |
| Cajón de dinero | Pulso ESC p | A través de la impresora (TCP, COM, RAW) | Windows | acción de cajón | pin 2/5, pulso | Sí | Sí | Receptor TCP (cuenta de pulsos) | Sí | No | Compatibilidad eléctrica 12/24 V no afirmada | Verificado por software |
| Lector USB HID (keyboard wedge) | Teclado | USB HID | Windows (WebView2) | motor de escaneo | perfil de teclado | Sí | Sí (ensamblador) | Inyección de teclado CDP | Sí | No | Lectores por debajo de ~35 ms entre caracteres; latencia real sin medir | Verificado por software |
| Lector Bluetooth HID | Teclado | Bluetooth HID | Windows | motor de escaneo | perfil de teclado | Misma ruta | Misma ruta | Ninguna propia | Sí | No | Ráfagas BT sin medir | Implementado, sin evidencia propia |
| Lector SPP (Bluetooth serie) | - | - | - | - | - | - | - | - | - | - | No soportado | No implementado |
| Terminal Android industrial (Zebra DataWedge) | Intent | Android broadcast | Android 7+ | `AndroidScanReceiver` | acción configurable | JVM 4/4 | Extras verificados en docs | Ninguno (sin emulador ni equipo) | No conectada al webview | No | No existe Runly POS Android | Implementado (adaptador) |
| Android por intent genérico (otros fabricantes) | Intent | Android broadcast | Android 7+ | ruta genérica | claves configuradas | JVM | - | Ninguno | No | No | Nombres de extras sin verificar | Implementado (adaptador) |
| Cámara (Inventario web) | zxing | Cámara del navegador | Navegador | Inventario | - | - | - | - | Sí | No | Fuera del Device Hub | Existente, fuera de F04 |
| Báscula | MT-SICS nivel 0 (S, SI, T, TA) | COM (RS-232 / USB-serie) | Windows | `scale.rs` | serie, unidad, espera | Sí | Sí (respuestas y errores) | Simulador MT-SICS en loopback | Sí | No | Sin protocolos continuos ni otros fabricantes; venta por peso bloqueada | Verificado por software |
| Pantalla del cliente | Proyección `runly.customer-display/v1` | Ventana nativa | Windows | `display.rs` | monitor, modo | Sí | Sí (proyección cerrada) | Monitor simulado `LAB-MONITOR-2`; ventana nativa real | Sí | No (monitor secundario físico sin usar) | Cambio de monitor detectado en la siguiente actualización, no por evento | Verificado por software |
| Impresora de etiquetas ZPL | ZPL II | LAN TCP, spooler RAW, COM | Windows | `label.rs` | dpi, tamaño, separación | Sí | Sí (saneamiento) | Receptor TCP y sumidero RAW | Sí | No | Sin logotipo ni rotación por elemento | Verificado por software |
| Impresora de etiquetas TSPL | TSPL/TSPL2 | LAN TCP, spooler RAW, COM | Windows | `label.rs` | dpi, tamaño, separación | Sí | Sí | Receptor TCP y sumidero RAW | Sí | No | Algunas conservan SIZE/GAP | Verificado por software |
| EPL, DPL, ESC/POS de etiquetas | - | - | - | - | - | - | - | - | - | - | - | No implementado |

## Consumidores

| Consumidor | Integración declarada | Integración real |
|---|---|---|
| Runly POS Windows | Todos los dispositivos de la tabla | Real: todos los comandos viven en el runtime local (Rust) |
| Runly Desktop Windows | Superficie `runly-desktop-windows` en el contrato del SDK | Ninguna: el host nativo carga un origen remoto y no expone comandos del Device Hub |
| Navegador (ERP web) | Superficie `browser`, sin runtime nativo | Ninguna a hardware. Inventario usa el motor de escaneo compartido en el navegador (teclado) |
| Vistas CUSTOM de RME3 | Superficie `rme3-custom-view`, sin runtime nativo | Ninguna |
| Android | Adaptador de captura | Ninguna en un webview |

Detalle por consumidor y seguridad en `docs/RUNLY_DEVICE_HUB_F04E_INTEGRATION_CERTIFICATION.md`, sección 4.
