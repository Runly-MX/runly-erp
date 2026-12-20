# Runly POS: preparacion de distribucion comercial (sin publicar)

Estado: preparado. **Canal Preview publicado el 2026-12-19** (rc.6, solo pruebas de aceptacion: prerelease
`pos-v0.11.0-rc.6` y runly.mx/runly-pos; ver `RUNLY_POS_PREVIEW_RC6_PUBLICATION.md`); nada desplegado por esta sesion. Produccion y piloto: **NO APTO** (B3-19/S8 abierto, ver
`RUNLY_POS_RELEASE_CERTIFICATION_E5.md`). Los hashes de cada candidato estan en `apps/local-runtime/dist/<build>/artifacts.json`
(se generan con `pnpm`/`node apps/local-runtime/scripts/build-pos.mjs`); no se copian aqui para que no queden obsoletos.

## 1. Candidatos
| Plataforma | Artefacto | Como se genera | Estado |
| --- | --- | --- | --- |
| Windows | `Runly POS_<ver>_x64-setup.exe` + `runly_local_runtime.exe` (build `product`, id `mx.runly.pos`) | `node apps/local-runtime/scripts/build-pos.mjs product` | sin firma; SmartScreen avisara |
| Windows (lab) | build `lab` (id `mx.runly.pos.lab`) | solo para laboratorios, nunca se distribuye | |
| Android | APK debug x86_64 (emulador) y aarch64 | `node apps/local-runtime/scripts/build-android.mjs --target <x86_64|aarch64>` | debug firmado con la llave de depuracion; no apto para Play |
| Android (Play) | AAB de distribucion arm64-v8a + x86_64 | `node apps/local-runtime/scripts/build-android.mjs --aab --version <v>` con la firma externa (seccion 2) | firmado con la llave de subida del propietario; escribe `aab-artifacts.json` |

**Candidato vigente: 0.11.0-rc.6** (commit `09ad6b1e9`, arbol limpio): AirFlow congelado mas la preparacion tecnica de F08. Artefactos,
SHA-256, pruebas y lista F08 en `docs/RUNLY_POS_RC6_CERTIFICATION.md`. Se conservan para certificar la actualizacion: rc.5 (anterior,
ruta rc.5 -> rc.6 probada), rc.4, `dist/lab-0.10.0-rc.1` y `dist/product-0.10.0-rc.2`. Los APK de rc.6 son de depuracion (solo pruebas);
lo distribuible en Android es el AAB firmado por el propietario.
**versionCode de Android**: se deriva de la version base (0.11.0 = 11000) e ignora el sufijo `-rc.N`, de modo que rc.4 y rc.5
tienen el mismo versionCode (11000, regla anterior). Desde `13c6be862` el codigo es mayor*10000000 + menor*100000 + parche*1000 + N de `-rc.N`
(999 para la final): 0.11.0-rc.6 = 1100006, 0.11.0 = 1100999. Siempre crece y queda por encima de 11000 (`scripts/android-version-code.mjs`).

## 2. Firma
- **Authenticode (Windows)**: certificado de firma de codigo (OV/EV) del propietario. Firmar el `.exe` y el instalador con
  `signtool sign /fd SHA256 /tr <timestamp> /td SHA256 /a <archivo>` y verificar con `signtool verify /pa`, o integrado en la compilacion:
  certificado en `Cert:\CurrentUser\My`, `RUNLY_WIN_SIGN_THUMBPRINT` y `RUNLY_WIN_SIGN_TIMESTAMP`, y `build-pos.mjs product` firma ejecutable,
  desinstalador e instalador (`scripts/win-sign.ps1`); `artifacts.json` dice `signed: true` solo con cadena de confianza valida.
  Flujo probado con un certificado desechable (`RUNLY_POS_RC6_CERTIFICATION.md` seccion 4). No se compra ni usa ninguno real aqui.
- **Firma de actualizaciones**: `src-tauri/src/update_sig.rs` verifica un manifiesto de version firmado con Ed25519 contra la llave
  publica fijada y el SHA-256 del instalador (`verify_release`; prueba unitaria con llaves desechables: firma valida, instalador
  distinto, manifiesto alterado y firma de otra llave se rechazan). Hoy el canal es `manual-installer` y `shell_update_check`
  informa `signedUpdater:false`: la verificacion existe pero **no hay descarga automatica conectada**. El flujo manual completo (verificar, lanzar el instalador verificado,
  actualizar conservando identidad, turno y ventas pendientes, rechazar alterados, ajenos, repetidos y anteriores) esta probado con llaves
  desechables en `scripts/signed-update-lab.mjs` (6/6). La llave privada de
  produccion la genera y guarda el propietario fuera del repo; las de prueba son desechables y nunca comerciales.
- **Android**: keystore de subida y firma de Play App Signing del propietario. `build-android.mjs --aab` lee `RUNLY_ANDROID_SIGNING` (archivo de
  propiedades fuera del repositorio con `storeFile` absoluto fuera del repositorio y `keyAlias`) y las contrasenas de `RUNLY_ANDROID_STORE_PASSWORD`
  y `RUNLY_ANDROID_KEY_PASSWORD`; se niega a usar archivos dentro del repositorio. Probado con un keystore desechable (seccion 3 del informe rc.6).

## 3. Dominios, DNS y TLS (F06a)
Dominio oficial del POS y subdominios por negocio: registro CNAME/A hacia el balanceador; un dominio propio del cliente se vincula
en Dominios (token TXT de verificacion) y solo entonces el Host resuelve la empresa. TLS: el mecanismo existente de Runly
Website (certificados por dominio en el borde). Nada de DNS ni emision real se ha hecho; las pruebas usaron hosts locales.

## 4. Configuracion de produccion y migraciones
Variables y secretos de la instancia: ver `.env.example` (no se reproducen). Migraciones pendientes sobre produccion:
`pos_app_domain` y las posteriores a la ultima version desplegada; se aplican con `pnpm db:migrate` por el propietario tras respaldo.
Orden: respaldo, migrar, desplegar API/web (`pnpm docker:release` + `./update-local.sh`), despues publicar el instalador.

## 5. Actualizacion, recuperacion y rollback
`docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md`: la actualizacion conserva `identity`, la cola y la configuracion local (probado en
`install-lab.mjs` I0-I10). Ruta certificada en Windows: 0.11.0-rc.5 -> 0.11.0-rc.6 y 0.10.0-rc.1 -> 0.11.0-rc.6, I8 3/3 en ambas.
En Android, rc.5 (11000) -> rc.6 (1100006) se actualiza y el regreso se rechaza (`INSTALL_FAILED_VERSION_DOWNGRADE`).
Rollback de cliente: reinstalar la version anterior sobre la actual (datos intactos mientras el esquema
local no cambie; si cambia, el candidato lo declara y el rollback exige restaurar el respaldo local). Rollback del servidor:
imagen anterior de la API; las migraciones son hacia adelante, no se revierten.

## 6. Google Play
Cuenta de desarrollador, ficha, politica de privacidad y declaracion de seguridad de datos del propietario; subir el AAB firmado
(`dist/android-<v>/Runly POS_<v>_release.aab`, comprobado contra `aab-artifacts.json`) a
la pista **interna**, luego cerrada, luego produccion. No se ha publicado nada.

## 7. Piloto
`docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`: una sola sucursal, una caja con respaldo central y reimpresion supervisada, sin operar
offline hasta cerrar F08. Condiciones de entrada: B3-19/S8 cerrado, I8 cerrado (cerrado desde rc.4: coordinacion del instalador, 3/3 en rc.6), instalador firmado, certificacion fisica de los
modelos de impresora usados, 72 h reales sin red.

## 8. Identidad visual
El icono Store con la marca "Runly POS" es **provisional**. El logotipo definitivo se sustituye en `apps/local-runtime/src-tauri/icons/`
y en el shell web sin tocar logica.
