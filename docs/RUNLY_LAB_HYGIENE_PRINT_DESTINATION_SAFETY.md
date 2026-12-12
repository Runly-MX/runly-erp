# Higiene de laboratorios: aperturas de OneNote y seguridad del destino de impresión

Fecha: 2026-12-11. Todo local: sin push, sin despliegue, sin migraciones. Commits: `f6ddda121` (runtime y UI), `d4fd0d4bd` (laboratorios).

## 1. Resumen

Las ventanas de OneNote ("OneNote is cleaning up from the last time it was open") las abrían **los laboratorios de Runly**. No es un fallo de Windows. Varios laboratorios y una prueba Rust buscaban a propósito la impresora con puerto `nul:` y le enviaban trabajos RAW reales al spooler, porque suponían que "el puerto descarta el trabajo y no se imprime nada". En este equipo esa impresora es **OneNote (Desktop)**, y su controlador abre `ONENOTE.EXE` con cada trabajo, sea cual sea el puerto. Varios trabajos seguidos acumulan instancias que se cuelgan.

El producto no elige impresoras por su cuenta: imprime solo en la impresora configurada o en la grabada en el trabajo, y nunca usa la predeterminada como respaldo. Había un riesgo menor en la UI del Device Hub, que también quedó corregido (sección 5).

## 2. Diagnóstico inicial (solo lectura)

| Elemento | Resultado |
|---|---|
| Impresoras instaladas | `Microsoft Print to PDF` (PORTPROMPT:), `OneNote (Desktop)` (controlador "Send to Microsoft OneNote 16 Driver", puerto `nul:`) |
| Impresora predeterminada de Windows | **OneNote (Desktop)** |
| Trabajos en cola | 0 |
| Procesos ONENOTE.EXE | 0 al empezar |
| Registro PrintService/Operational | deshabilitado (no se activó: sería un cambio global) |
| Registro Application | 6 eventos "Application Hang" de ONENOTE.EXE 16.0.18227 a las 07:12 de hoy |
| Correlación | `edge-hybrid-pos-lab` se ejecutó a las 06:56 y 06:57 de hoy (`.artifacts/f03c-hybrid-pos-20552-*`, `-25296-*`). Windows registra el evento al cerrar una ventana colgada, así que 07:12 es la hora del cierre, no la del lanzamiento |

## 3. Causa raíz demostrada

Reproducción acotada: **un solo** trabajo, con la prueba existente `raw_escpos_goes_through_the_real_spooler_with_the_raw_datatype` (código anterior al arreglo) y un monitor de procesos de solo lectura:

```
19:42:10.21 JOB OneNote (Desktop) id=63 doc=Prueba RAW F04-A status=Printing, Retained
19:42:10.85 NEW pid=36140 ONENOTE.EXE /insertdoc "...\INetCache\{E7C7...}.xps" parent=printfilterpipelinesvc.exe
```

El servicio de filtros del spooler de Windows (`printfilterpipelinesvc.exe`) lanza OneNote para insertar el documento. Que el puerto sea `nul:` no lo impide. Esa ventana de OneNote (pid 36140) quedó abierta: no se cerró automáticamente.

## 4. Código responsable y laboratorios afectados

| Origen | Qué hacía | Trabajos a OneNote por ejecución |
|---|---|---|
| `scripts/device-hub-f04b-perf-lab.mjs` | medición `windowsSpoolerRaw`: 20 reimpresiones RAW sin receptor | **20** |
| `scripts/edge-hybrid-pos-lab.mjs` | configuraba OneNote como impresora de la caja en modo **AUTO** sobre release-lab **sin** receptor; todo trabajo sin propósito asignado iba al spooler | variable |
| `scripts/device-hub-lab.mjs` (R1) | una venta por el spooler real a la impresora `nul:` | 1 |
| `src-tauri/tests/print_win.rs` (prueba ignorada RAW) | un trabajo RAW a la impresora `nul:` | 1 |
| `scripts/device-hub-f04b-lab.mjs` | exigía OneNote como requisito y la configuraba; con receptor activo no salía nada al spooler | 0 (dependía de OneNote) |

Sin impacto: `receipt-lab`, `edge-pos-lab` (Microsoft Print to PDF con archivo de salida explícito; sin diálogo ni aplicación externa), `till-lab`, `refund-lab`, `pos-lab`, `https-lab`, `commerce-lab`, `scan-engine-lab`, `edge-lab`, `edge-permanent-lab` y `edge-install-*` (no envían al spooler de Windows).

Búsquedas sin resultados en el runtime, la UI y los scripts: `ShellExecute`, verbo `print`/`printto`, apertura por asociación de archivos, `SendKeys`/`SendInput`/`keybd_event`/robotjs. `GetDefaultPrinterW` solo marca la etiqueta "(predeterminada de Windows)"; nunca elige destino.

## 5. Correcciones

**Runtime (`print.rs`, `f6ddda121`).**
- Nuevo destino reservado `LAB_SINK_PRINTER = "Runly Lab RAW sink"`. No es una impresora de Windows y solo se resuelve al receptor controlado (`RUNLY_LR_RAW_SINK_DIR`, solo en builds de depuración o release-lab). Sin receptor es una impresora inexistente: `PRINTER_NOT_FOUND`, sin sustituto. Los labs ya no necesitan ninguna impresora instalada.
- Se mantiene el desvío al receptor dentro de `raw()`: con el receptor activo, ningún trabajo RAW llega al spooler, sea cual sea el nombre.
- `printers()` añade `virtual` (OneNote, Print to PDF, XPS, Fax, puertos `nul:` y `PORTPROMPT:`).

**UI del producto (`f6ddda121`).**
- Asistente del Device Hub ("Impresora de Windows"): el selector no tenía opción vacía, así que el navegador preseleccionaba la primera impresora habilitada. En este equipo era OneNote, porque Print to PDF aparece deshabilitada. Ahora empieza en "Elige una impresora", y el servidor ya rechazaba un destino vacío ("Elige el puerto o la impresora").
- Las impresoras virtuales se etiquetan "virtual, no es de tickets" y siguen disponibles si alguien las elige a propósito.

**Laboratorios (`d4fd0d4bd`).**
- `scripts/lab-print-targets.mjs`: `LAB_SINK_PRINTER` y `authorizedSpoolerPrinter()`. Un escenario de spooler real solo corre contra la impresora indicada en `RUNLY_LAB_SPOOLER_PRINTER`. Sin esa variable se informa `SKIP ... NOT EXECUTED`, nunca como aprobado. Si el nombre no existe, es OneNote, es la predeterminada de Windows o pide archivo, aborta con un error claro y no elige otra.
- `device-hub-lab`: todo por el destino del receptor. Nuevo paso R0: sin receptor, `PRINTER_NOT_FOUND` y ningún trabajo de spooler. R1 queda condicionado a la autorización.
- `device-hub-f04b-lab`: deja de exigir OneNote.
- `device-hub-f04b-perf-lab`: la medición de spooler queda condicionada (`windowsSpoolerRaw: { notExecuted }`).
- `edge-hybrid-pos-lab`: cada caja release-lab tiene su propio receptor (`<ROOT>/sink-<caja>`) y la impresora AUTO es el destino del receptor.
- `print_win.rs`: la prueba RAW usa solo `RUNLY_LAB_SPOOLER_PRINTER` y rechaza OneNote y la predeterminada.

No se tocó Windows: ni la predeterminada, ni los controladores, ni las colas, ni OneNote.

## 6. Pruebas obligatorias y evidencias

| # | Prueba | Evidencia |
|---|---|---|
| 1 | OneNote instalada y no seleccionada | `device-hub-lab` E1 enumera `OneNote (Desktop)@nul:` y ningún paso la usa; `lab-print-targets.test.mjs` (lista real del equipo) devuelve `skip` |
| 2 | Destino inexistente: fallo seguro | R0 (`PRINTER_NOT_FOUND`, sin trabajo); `print_lab_sink.rs`; `RUNLY_LAB_SPOOLER_PRINTER="Runly Lab Thermal"` provoca `LAB_PRINTER_NOT_FOUND` antes de enviar |
| 3 | La predeterminada no es respaldo | La predeterminada real es OneNote y no recibió nada en ninguna ejecución; el autotest simula otra predeterminada sin tocar Windows (`LAB_PRINTER_REFUSED: ... Windows default`); nombrar OneNote provoca `LAB_PRINTER_REFUSED` |
| 4 | Una venta, un trabajo | `device-hub-lab` P1; F04-B L1 (un trabajo en la impresora de ventas); híbrido HP2 (un trabajo, un pulso) |
| 5 | Una devolución, un trabajo | F04-B L4: la nota va a la impresora asignada a devoluciones |
| 6 | Una reimpresión no activa otro dispositivo | `device-hub-lab` P2; F04-B L2 (no se abre el cajón ni hay pulsos) |
| 7 | El escaneo no envía teclas a ventanas ajenas | Los labs teclean con Playwright por CDP (`Input.dispatchKeyEvent` a la página de WebView2), no con eventos del sistema operativo; no hay SendInput ni ganchos; el motor F04-C solo lee teclas de su propia ventana (ADR de F04-C) |
| 8 | Repeticiones sin OneNote nuevo | Monitor 19:47–20:12 (`ONENOTE.EXE`, `splwow64`, colas): `device-hub-lab` ×3, prueba RAW ×3 más 2 rechazos, `device-hub-f04b-lab`, `edge-hybrid-pos-lab`, `device-hub-f04b-perf-lab` → **0 procesos nuevos, 0 trabajos en cola**; solo el pid 36140 de la reproducción |
| 9 | Limpieza | Tras las ejecuciones: 0 procesos `runly_local_runtime`, 0 contenedores con `runly.session`, 0 carpetas `runly-f04a-lab-*`/`runly-f04b-lab-*`/híbrido nuevas en %TEMP% |
| 10 | Garantías intactas | `device-hub-lab` 20 OK, 1 SKIP declarado (F1–F5 UNKNOWN, Z2 integridad); F04-B 33/33 (U1–U5, K1–K4, Z3); híbrido 18/18; perf PF1/PF2; cargo 117/0 (22 binarios); `lab-print-targets` 4/4 |

Procesos ONENOTE.EXE: antes del arreglo, 1 por trabajo (demostrado); después, 0 en todas las ejecuciones.

## 7. Destinos de impresión por laboratorio (después)

| Laboratorio | RAW ESC/POS | Spooler real | Otros |
|---|---|---|---|
| device-hub-lab | receptor (`Runly Lab RAW sink`) | solo `RUNLY_LAB_SPOOLER_PRINTER` | PDF solo para comprobar el rechazo `PRINTER_NEEDS_DIALOG` |
| device-hub-f04b-lab | receptor + TCP de bucle local + COM simulado | no | |
| device-hub-f04b-perf-lab | receptor + TCP de bucle local | solo `RUNLY_LAB_SPOOLER_PRINTER` | |
| edge-hybrid-pos-lab | TCP de bucle local (ventas) + receptor propio por caja | no | PDF a la carpeta de evidencias |
| receipt-lab, edge-pos-lab | n/a | Print to PDF con archivo de salida explícito | |

## 8. Riesgos residuales

- **El spooler RAW real queda sin cubrir** en este equipo hasta que el propietario indique una impresora de laboratorio en `RUNLY_LAB_SPOOLER_PRINTER`. Instalar una ("Generic / Text Only" en un puerto de archivo) requiere añadir un controlador, y eso está prohibido en esta tarea. La ruta `OpenPrinter/StartDocPrinter(RAW)` quedó demostrada el 2026-12-11 en la reproducción (trabajo 63 aceptado), pero no se volverá a ejecutar sin autorización.
- `receipt-lab` y `edge-pos-lab` siguen usando Microsoft Print to PDF por nombre, con archivo explícito. Es seguro (sin diálogo ni aplicación), pero es una impresora del sistema; si falta, el lab falla en lugar de sustituirla.
- En el producto, una persona puede elegir OneNote a propósito y cada ticket abriría OneNote. Queda permitido, como pide la tarea, y ahora la etiqueta avisa.
- El monitor sondea cada 300 ms y vería cualquier proceso de OneNote, que vive segundos. Sin el registro PrintService/Operational activo no hay traza del spooler para fechas anteriores.
- Se acumulan carpetas `runly-*` en %TEMP% (4332) creadas sobre todo por pruebas cargo y labs antiguos. No se borraron: no se puede atribuir cada una con seguridad. Los labs revisados sí limpian las suyas.
- La ventana de OneNote del pid 36140 (reproducción) sigue abierta para que la cierre el propietario.

## 9. Dictamen

Causa raíz: demostrada y corregida en origen. Higiene de impresión de los labs: APTO. Protección del producto: APTO, sin cambios en las garantías comerciales ni en UNKNOWN. Spooler RAW real: NO EJECUTADO hasta que haya una impresora de laboratorio autorizada. F04-D: no iniciado.
