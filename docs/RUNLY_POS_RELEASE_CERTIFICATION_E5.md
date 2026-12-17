# Runly POS: certificacion de release local (Entrega 5)

Fecha: 2026-12-17. Candidato **0.10.0-rc.2**, commit de compilacion `aeb9f4d1f` (Windows sin firmar; APK de depuracion ARM64 y x86_64).
Dictamen: **produccion NO APTO, piloto NO APTO** (B3-19/S8 abierto, I8 no reproducido de forma estable, sin firma, sin hardware).

## Comprobado localmente
| Area | Evidencia | Resultado |
| --- | --- | --- |
| PostgreSQL POS/catalogo, esquema actual | `test-commerce-current-schema.mjs` completo | 303/304 pasan, 1 omitida, 0 fallan |
| Regresiones de la entrega | Analytics: fixtures con unidades/hash viejos y **1 defecto real** (dia del reporte de merma con doble conversion de zona, corregido en `pos-analytics-service.js`); F02-A: fixture anterior a R08; CP4: choque de claves entre suites paralelas | corregidos sin quitar ni debilitar pruebas. No se comparo contra una revision anterior en entorno desechable: se diagnostico desde el error |
| Laboratorios con ejecutable real (rc.2) | commerce-lab 23 OK; commerce-pro-lab 8 OK; refund-lab 24 OK; f05c0-refund-lab 19 OK; f05c0-pos-lab 45 OK; receipt-lab 25 OK, 0 FAIL (el proceso termino en error de limpieza EBUSY del directorio temporal, no de una verificacion) | aprobado |
| Instalar/actualizar/desinstalar | `install-lab.mjs` 0.10.0-rc.1 a rc.2: I0-I7 OK | ver I8 abajo |
| Windows shell, caja | shell-lab 12/12, till-lab 30/30 (corridas de la Entrega 4 sobre el mismo codigo de shell) | aprobado |
| Runtime nativo | `cargo test --lib` incluye `net_contain` y `update_sig` (verificacion de firma Ed25519 + SHA-256 con llaves desechables) | aprobado |
| Android | emulador x86_64 12/12 (Entrega 4); **APK arm64 compilado** (45,7 MB, SHA-256 `226970486b6a...`; contiene solo `arm64-v8a`) | arm64: solo compilacion, sin ejecucion (no hay emulador ARM ni telefono) |
| Dominios y shell web | PostgreSQL 6/6, guardia 7/7, navegador 41/41 | aprobado |
| Monitor de operacion prolongada | `soak-monitor.mjs report` con muestras sinteticas | funciona; las 72 h reales no se corrieron |

## B3-19 / S8: ABIERTO (mitigado, no cerrado)
Implementado: argumentos del navegador (sin segundo plano, sin DNS externo, proxy muerto), proxy de entorno muerto solo mientras
WebView2 arranca (`net_contain.rs`, el cliente HTTP de la caja conserva su proxy), y los mismos argumentos para la ventana de la pantalla del cliente.
Prueba reproducible (`scripts/webview2-containment-proof.mjs`, censo de conexiones por proceso contra una linea base):
- Linea base: 2 conexiones externas del NetworkService a Microsoft (443/80) en cada corrida.
- Contenida, 3 corridas de 50 s y 1 de 180 s: **0** conexiones externas.
- Contenida, 1 corrida de 13 min en reposo: **1 conexion directa del proceso navegador** (`browser`, 443, direccion Azure de Microsoft). El laboratorio `edge-pos-lab` con actividad completa tambien la encontro (59 OK, 1 FAIL: censo B3-19).
Conclusion: el trafico del NetworkService queda contenido; el del proceso navegador no, y no se logro atribuirlo (la resolucion inversa no sirve).
La contencion efectiva requiere un mecanismo del sistema operativo fuera de WebView2 (regla del Firewall de Windows por usuario dedicado,
con privilegios de administrador y un usuario de Windows exclusivo para la caja). No se aplico: seria un cambio de red del equipo. Queda para F08.

## I8 (desinstalar tras cierre forzado)
En `install-lab` falla 2 de 3 ciclos (tambien con el instalador anterior); en una reproduccion aislada
(instalar, abrir, `taskkill /F /T`, desinstalar al instante) pasa 9/9 con o sin espera. El gancho `NSIS_HOOK_PREUNINSTALL` corre antes de la
comprobacion de Tauri, de modo que el orden no es la causa. No se diagnostico la diferencia con el laboratorio (probable interferencia de procesos
WebView2 huerfanos o del entorno de depuracion remota). Sin cambios en el instalador. La perdida de datos no ocurre en ningun caso observado (el almacen se conserva).
No pude repetir el laboratorio completo despues: el directorio de datos `mx.runly.pos.lab` quedo con restos de mi reproduccion y borrarlo
fue rechazado por el permiso (ver acciones del propietario).

## No ejecutado
- Impresion GDI con varios ejemplares y resultado desconocido en Windows, ESC/POS contra un receptor controlado, politica de impresion firmada en caja autonoma real: requieren impresora o receptor fisico (ver `RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md`); las partes logicas estan cubiertas por PostgreSQL y Rust.
- Rendimiento integral con cajas concurrentes y sincronizacion interrumpida: solo lo que cubren `till-lab`, `receipt-lab` y `commerce-lab`.
- `edge-pos-lab`, `edge-permanent-lab` (logotipos historicos) y recuperacion de cancelaciones desde respaldo: no se repitieron con rc.2 salvo `edge-pos-lab`.
- Operacion de 72 h reales (`RUNLY_POS_LONG_OFFLINE_F08.md`).
- Comparacion de las 3 suites PostgreSQL contra una base anterior.

## Requiere al propietario, hardware o credenciales (F08)
1. Authenticode, llave de firma de actualizaciones, cuenta y firma de Google Play (`RUNLY_POS_DISTRIBUTION_RUNBOOK.md`).
2. Hardware: impresoras Epson/Star/CLine por modelo, cajones, lectores, basculas, pantallas, telefonos y tabletas reales (camara, Keystore, ARM64 en ejecucion).
3. 72 h reales sin red; DNS y TLS reales; logotipo definitivo.
4. Decision sobre B3-19: aislamiento por Firewall/usuario dedicado, o aceptar el riesgo documentado.
5. Borrar los restos de mi reproduccion de I8 (`%LOCALAPPDATA%\mx.runly.pos.lab`, `%TEMP%\runly-i8diag`, `%TEMP%\runly-f02d-lab-46788`) y volver a correr `install-lab.mjs` con `RUNLY_LAB_FROM_VERSION=0.10.0-rc.1 RUNLY_LAB_TO_VERSION=0.10.0-rc.2`.

## Recursos
Conservados: `target-pos` (debug, 28 GB: lo exige el preflight de todos los laboratorios), `target-pos-lab` (9,7 GB) y `target-pos-product` (2,3 GB) para reconstruir y comparar;
`dist/` con lab y product 0.10.0-rc.1 y rc.2 y `android-0.10.0-rc.2/`. Eliminados: dist 0.9.x y `target-pos-android` (3 GB aprox.). Espacio libre en D: 306 GB antes y 306 GB despues
(otras sesiones lo mueven; recuperado por mi: ~3,2 GB). Sin emuladores, contenedores ni VM propios en ejecucion.
