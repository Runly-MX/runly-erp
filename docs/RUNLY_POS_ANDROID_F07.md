# Runly POS en Android (F07)

Estado: funcional en emulador (2026-12-17, commits locales sin push). Produccion y piloto: NO APTO. Certificacion en
telefonos y tabletas reales, firma y Google Play: F08.

## Que es

El mismo runtime Rust que Windows (`apps/local-runtime/src-tauri`), compilado como libreria Android y alojado por Tauri 2 en un
WebView con la misma interfaz (`apps/local-runtime/ui`). No es un contenedor web: identidad del dispositivo, SQLite, folios,
cupos, ventas sin conexion, cola de sincronizacion y comprobantes viven en Rust y funcionan sin red.

| Capacidad | Android | Nota |
| --- | --- | --- |
| Almacenamiento protegido | Android Keystore (AES-256-GCM, clave no exportable, el proposito va como dato autenticado) | `vault_android.rs`; equivalente a DPAPI en Windows |
| Vinculacion, empresa, sucursal, caja, operadores con PIN | Igual que Windows | asistente `setup.js` con paso de preparacion compartido (`readiness.js`) |
| Venta sin conexion, folios, cupos, corte de caja | Igual que Windows | mismo codigo Rust |
| Sincronizacion y recuperacion tras reinicio | Igual que Windows | verificado en emulador |
| Lectura de codigos | Camara (BarcodeDetector del WebView) y lectores en modo teclado | la camara entra por el mismo motor de escaneo (origen CAMERA) |
| Impresion ESC/POS | Por red (direccion de la impresora) y por Bluetooth clasico (SPP, ya emparejada en Android), desde 0.11.0-rc.14 | red verificada en emulador; Bluetooth sin probar con una impresora real; `bt_android.rs` |
| Pantalla del cliente, basculas | No disponible: la API responde DISPLAY_UNSUPPORTED / no soportado | |
| Modo kiosco | Pantalla completa del sistema; el fijado de pantalla es un ajuste de Android | el bloqueo de operador y la salida con supervisor son los de la interfaz |

## Construir

`node apps/local-runtime/scripts/build-android.mjs [--target x86_64|aarch64]` (requiere SDK/NDK; `gen/` se regenera y esta
ignorado). Aplica el permiso de camara al manifiesto y rodea el limite de enlaces simbolicos de Windows (copia y reduce la
libreria, y empaqueta con Gradle sin la tarea Rust). El APK es de depuracion firmado con la clave de depuracion.

## Laboratorio

`node apps/local-runtime/scripts/android-lab.mjs` contra un emulador desechable (AVD `RunlyPosLab`, copia de la configuracion
de otro AVD, creado y eliminado por quien ejecuta; nunca los AVD del desarrollador) y el backend real sobre PostgreSQL
desechable por `adb reverse` (loopback). Resultado 2026-12-17: 12/12 (Keystore, asistente, vinculacion, descarga, reinicio con
la identidad intacta, 2 ventas sin conexion, reinicio con ventas pendientes, consolidacion al volver la red, camara con vista
previa, lectura CAMERA que agrega el producto, sin desborde horizontal en 412 px).

Resultado 2026-12-30 (0.11.0-rc.14): 20/20; agrega impresora de red desde Equipos, ticket automatico y diseno en horizontal.

## Limites y comprobaciones fisicas (F08)

- Solo se probo x86_64 en emulador; el APK arm64 compila pero no se ejecuto.
- La decodificacion de codigos por camara depende de los servicios de Google del equipo; en el emulador solo se comprobo la vista
  previa y la ruta del motor, no la lectura de un codigo real. Un equipo sin ese soporte lo dice y conserva lectores HID.
- El Keystore del emulador es de software; la proteccion respaldada por hardware se comprueba en un equipo fisico.
- Sin prueba con lectores, impresoras Bluetooth, tabletas ni 72 h sin red reales. No se declara compatibilidad de hardware.
- Optimizacion de bateria, reinicio del telefono y modo propietario de dispositivo (kiosco de verdad) quedan para F08.
