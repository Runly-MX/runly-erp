# Runly POS: preparacion de distribucion comercial (sin publicar)

Estado: preparado, **nada publicado ni desplegado**. Produccion y piloto: **NO APTO** (B3-19/S8 abierto, ver
`RUNLY_POS_RELEASE_CERTIFICATION_E5.md`). Los hashes de cada candidato estan en `apps/local-runtime/dist/<build>/artifacts.json`
(se generan con `pnpm`/`node apps/local-runtime/scripts/build-pos.mjs`); no se copian aqui para que no queden obsoletos.

## 1. Candidatos
| Plataforma | Artefacto | Como se genera | Estado |
| --- | --- | --- | --- |
| Windows | `Runly POS_<ver>_x64-setup.exe` + `runly_local_runtime.exe` (build `product`, id `mx.runly.pos`) | `node apps/local-runtime/scripts/build-pos.mjs product` | sin firma; SmartScreen avisara |
| Windows (lab) | build `lab` (id `mx.runly.pos.lab`) | solo para laboratorios, nunca se distribuye | |
| Android | APK debug x86_64 (emulador) y aarch64 | `node apps/local-runtime/scripts/build-android.mjs --target <x86_64|aarch64>` | debug firmado con la llave de depuracion; no apto para Play |

**Candidato vigente: 0.11.0-rc.5** (commit `559b171cf`, arbol limpio), con AirFlow congelado. Los artefactos, los SHA-256 y las
pruebas corridas sobre ellos estan en `docs/RUNLY_POS_RC5_CERTIFICATION.md`. Se conservan para certificar la actualizacion:
`dist/product-0.11.0-rc.4`, `dist/lab-0.11.0-rc.4`, `dist/android-0.11.0-rc.4` (sin modificar ni renombrar) y `dist/lab-0.10.0-rc.1`.
**versionCode de Android**: se deriva de la version base (0.11.0 = 11000) e ignora el sufijo `-rc.N`, de modo que rc.4 y rc.5
tienen el mismo versionCode. Instalado a mano (APK de depuracion) se actualiza igual, porque Android solo rechaza un versionCode menor;
Google Play exige uno estrictamente mayor por cada AAB, asi que antes de publicar hay que derivarlo tambien del numero de candidato (F08).

## 2. Firma
- **Authenticode (Windows)**: certificado de firma de codigo (OV/EV) del propietario. Firmar el `.exe` y el instalador con
  `signtool sign /fd SHA256 /tr <timestamp> /td SHA256 /a <archivo>` y verificar con `signtool verify /pa`. No se compra ni usa ninguno aqui.
- **Firma de actualizaciones**: `src-tauri/src/update_sig.rs` verifica un manifiesto de version firmado con Ed25519 contra la llave
  publica fijada y el SHA-256 del instalador (`verify_release`; prueba unitaria con llaves desechables: firma valida, instalador
  distinto, manifiesto alterado y firma de otra llave se rechazan). Hoy el canal es `manual-installer` y `shell_update_check`
  informa `signedUpdater:false`: la verificacion existe pero **no hay descarga automatica conectada**. La llave privada de
  produccion la genera y guarda el propietario fuera del repo; las de prueba son desechables y nunca comerciales.
- **Android**: keystore de subida y firma de Play App Signing del propietario; el APK/AAB de release se firma con ella.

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
`install-lab.mjs` I0-I10). Ruta certificada en Windows: 0.11.0-rc.4 -> 0.11.0-rc.5 y 0.10.0-rc.1 -> 0.11.0-rc.5, I8 3/3 en ambas.
Rollback de cliente: reinstalar la version anterior sobre la actual (datos intactos mientras el esquema
local no cambie; si cambia, el candidato lo declara y el rollback exige restaurar el respaldo local). Rollback del servidor:
imagen anterior de la API; las migraciones son hacia adelante, no se revierten.

## 6. Google Play
Cuenta de desarrollador, ficha, politica de privacidad y declaracion de seguridad de datos del propietario; subir un AAB firmado a
la pista **interna**, luego cerrada, luego produccion. No se ha publicado nada.

## 7. Piloto
`docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`: una sola sucursal, una caja con respaldo central y reimpresion supervisada, sin operar
offline hasta cerrar F08. Condiciones de entrada: B3-19/S8 cerrado, I8 cerrado (cerrado desde rc.4: coordinacion del instalador, 3/3 en rc.5), instalador firmado, certificacion fisica de los
modelos de impresora usados, 72 h reales sin red.

## 8. Identidad visual
El icono Store con la marca "Runly POS" es **provisional**. El logotipo definitivo se sustituye en `apps/local-runtime/src-tauri/icons/`
y en el shell web sin tocar logica.
