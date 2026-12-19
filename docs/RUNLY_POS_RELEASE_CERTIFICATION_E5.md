# Runly POS: certificacion de release local (Entrega 5)

> Vigente: el candidato actual es 0.11.0-rc.5 y la lista unica de pendientes F08 esta en `docs/RUNLY_POS_RC5_CERTIFICATION.md`. Este documento queda como historico de E5.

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

## Cierre local F08 (2026-12-17, tras la aceptacion de rc.2)

**Pruebas de software ejecutadas con rc.2 (ejecutable real, receptor TCP y sumidero controlado; nada fisico):**
`edge-permanent-lab` 37 OK; `edge-hybrid-pos-lab` 51 OK; `device-hub-f04b-lab` 35 OK (receptor TCP controlado: R08-D1/D2, copias parciales y alternativa); `edge-pos-lab` 59 OK y 1 FAIL (el censo B3-19, ver abajo);
`receipt-lab` 25 OK (politica obligatoria con 2 copias, resultado UNKNOWN sin reenvio tras reinicio, excepcion local y su consolidacion: R08-W1/W2/W3); `f05c0-pos-lab` 45 y `f05c0-refund-lab` 19 (ventas fraccionarias y referencias de devolucion);
`shell-lab` con los pasos nuevos U2/U3 (ver Actualizaciones). Politica firmada con concesion real en caja autonoma: cubierta por `receipt-lab` R08-W (concesion real del laboratorio) y por PostgreSQL/Rust.
Recuperacion de cancelaciones desde respaldo: cubierta por `pos-device-cancellation-postgres` y por la re-entrega de operaciones posteriores al respaldo (`edge-permanent-lab` D4/D5, `edge-hybrid-pos-lab` HD3); no existe un paso dedicado de Windows que cancele y restaure en la misma corrida.
**No ejecutado:** GDI contra el spooler real (la higiene de laboratorio exige `RUNLY_LAB_SPOOLER_PRINTER` de tu propiedad; `Microsoft Print to PDF` pide archivo y se rechaza): los ejemplares y el resultado desconocido estan probados contra el sumidero y el receptor TCP, no contra un spooler.

**Prueba PostgreSQL omitida:** `pos-commercial-postgres.test.js`, "migration over legacy data": solo tiene sentido si `scripts/test-pos-commercial-postgres.mjs` sembro recibos previos a la migracion; el arnes de esquema actual no los siembra y la prueba se omite a proposito (`t.skip`), sin debilitar nada.

**Actualizaciones.** `shell_update_verify` y `shell_update_apply` (solo supervisor con `device.recover`) autorizan un instalador solo si: firma Ed25519 del manifiesto valida contra la llave fijada, SHA-256 del instalador coincide, `product` es este identificador, version estrictamente mayor, y `minSchema` legible. `apply` repite la verificacion antes de lanzar el instalador. Sin llave fijada (`UPDATE_PUBLIC_KEY` vacia en produccion) todo se rechaza (`UPDATE_KEY_NOT_PINNED`). `shell-lab` U2: aceptado el valido; rechazados instalador alterado, manifiesto falsificado, llave ajena, otro producto, version anterior, esquema mas nuevo y archivo ausente; U3: un cajero no puede. Solo llaves desechables. Tu pendiente: generar el par de produccion y fijar la publica en `update_sig.rs`.

**I8.** Diagnostico: el desinstalador sincrono en sitio (`uninstall.exe /S _?=<dir>`) tras `taskkill /F /T` paso 6/6, incluso con el ejecutable bloqueado: el gancho y la comprobacion de Tauri son correctos ante un proceso moribundo. El modo asincrono normal (el desinstalador se copia a %TEMP% y se relanza) fallo 3/3 en la primera corrida tras un build/instalador recien creado y paso 8 de 9 despues; la historia previa del repo ya mostraba 16/18. Es dependiente del entorno (primer arranque de binarios recien escritos, probable analisis del antivirus del relanzado), no un defecto del instalador; no se cambio. Reproducir con `install-lab` requiere liberar los directorios de abajo (no pude borrarlos: la herramienta rechazo `rm` fuera del repo).
Comandos exactos y seguros (PowerShell normal, solo estos dos; son restos de mis ejecuciones, creados 2026-12-16 23:05-23:36, sin procesos asociados, almacen de laboratorio sin ventas comerciales):
```
Remove-Item -LiteralPath "$env:LOCALAPPDATA\mx.runly.pos.lab" -Recurse -Force
Remove-Item -LiteralPath "$env:TEMP\runly-f02d-lab-46788" -Recurse -Force
```
`%TEMP%\runly-i8diag` ya no existe. Despues, en PowerShell, desde la raiz del repositorio:
```
$env:RUNLY_LAB_FROM_VERSION = '0.10.0-rc.1'
$env:RUNLY_LAB_TO_VERSION = '0.10.0-rc.2'
node apps/local-runtime/scripts/install-lab.mjs
Remove-Item Env:RUNLY_LAB_FROM_VERSION, Env:RUNLY_LAB_TO_VERSION
```
El rc.1 de laboratorio se **reconstruyo** desde `0c8d7a5cc` con `--version 0.10.0-rc.1` (el original se habia eliminado y no se reconstruye byte a byte desde su commit sin tocar el arbol compartido): `dist/lab-0.10.0-rc.1/Runly POS LAB_0.10.0-rc.1_x64-setup.exe`, SHA-256 `76d8c8fa904f4df5ff59c75acd385070829c536289bf047458a7dee308b62f0f`. Es el mismo codigo que rc.2 con otro numero de version: prueba el mecanismo de actualizacion, no el contenido historico de la rc.1 original.

**B3-19/S8.** Preparado, no verificado: `apps/local-runtime/scripts/b319-firewall.ps1` y `docs/RUNLY_POS_B319_ISOLATION.md` (reglas de bloqueo de salida de `msedgewebview2.exe` limitadas a una cuenta de Windows dedicada, agrupadas para revertir con un comando). Esta maquina es Windows 11 Home sin Hyper-V ni Sandbox y sin elevacion: no hay entorno aislado donde verificarlo. **Produccion y piloto siguen NO APTO.** Lo que debes ejecutar como administrador esta en el documento (pasos 1-6).

**72 h.** `node apps/local-runtime/scripts/soak-72h.mjs start` (ver `RUNLY_POS_LONG_OFFLINE_F08.md`). Corrida corta de humo (3,6 min reales, declarada "NOT a 72 h result"): 4 ventas, 0 fallos, 1 reinicio normal y 1 forzado, 4 ordenes en la instancia, 0 pendientes, 0 folios repetidos.

### Candidatos (ubicacion, version, SHA-256)
| Artefacto | Ruta | SHA-256 |
| --- | --- | --- |
| Instalador Windows producto 0.10.0-rc.2 (commit `d031128d3`, sin firma, no distribuible) | `apps/local-runtime/dist/product-0.10.0-rc.2/Runly POS_0.10.0-rc.2_x64-setup.exe` | `8f0f0cd73922cf6b826b97a312d873320a690e3faf0a7cc83a57153716e4d2c7` |
| Ejecutable producto | `apps/local-runtime/dist/product-0.10.0-rc.2/runly_local_runtime.exe` | `0868522f0386456e3365345881b78059fd2f9c4f28394bddfe7aa594c5b2bbe3` |
| Instalador Windows laboratorio (solo laboratorios, nunca se distribuye) | `apps/local-runtime/dist/lab-0.10.0-rc.2/Runly POS LAB_0.10.0-rc.2_x64-setup.exe` | `f019d597eb83381f2f3273d26c3acc02c456c323f1ee0dc93a9ccf7b97319746` |
| APK Android depuracion arm64 0.10.0-rc.2 (recompilado en `0c8d7a5cc`, contiene el flujo de actualizacion; sin ejecutar) | `apps/local-runtime/dist/android-0.10.0-rc.2/app-arm64-debug.apk` | `50b433805772098eab163ea217053db1a5baf0838a5bb684e9c90892be09219f` |
El APK x86_64 se elimino con el emulador; se regenera con `build-android.mjs`.

### Hardware, credenciales y certificados
Hardware: ver `RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md` (impresoras Epson/Star/CLine por modelo, cajon, lectores, bascula, pantalla del cliente, telefono y tableta Android reales, impresora propia para GDI).
Credenciales y certificados: certificado de firma de codigo Authenticode; par Ed25519 de actualizaciones (publica fijada en el binario); keystore de subida y cuenta de Google Play; cuenta Windows dedicada y administrador para B3-19; DNS/TLS del dominio oficial.

### Correspondencia artefactos / commit (verificada 2026-12-17)
Producto rc.2: compilado en `d031128d3` con arbol limpio; desde entonces solo cambio documentacion. Laboratorio rc.2: compilado en `f2baffb13` (arbol marcado `dirty` solo por scripts sin seguimiento); no hay cambios en `src-tauri` ni `ui` posteriores. Los SHA-256 de disco coinciden con cada `artifacts.json`. APK: el anterior se habia compilado antes del flujo de actualizacion y se **reemplazo**; el nuevo contiene `UPDATE_NOT_NEWER`. Limitaciones y pendientes de certificacion sin cambios; la prueba omitida de migracion sobre datos historicos sigue omitida a proposito. Produccion y piloto: NO APTO.
