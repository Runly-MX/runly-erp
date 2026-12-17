# Runly POS: certificacion de release local (Entrega 5)

Fecha: 2026-12-17. Candidato 0.10.0-rc.1 (Windows, sin firmar) y APK de depuracion x86_64. Dictamen: **produccion NO APTO,
piloto NO APTO**. Esta pagina separa lo comprobado localmente de lo que exige hardware, certificados o al propietario.

## Comprobado localmente

| Area | Evidencia | Resultado |
| --- | --- | --- |
| Candidato Windows de producto | `build-pos.mjs product 0.10.0-rc.1`: instalador NSIS por usuario, escaneo de textos de laboratorio en el ejecutable | aprobado, sin firma (`signed:false`, `distributable:false`) |
| Instalar, actualizar, desinstalar | `install-lab.mjs` (variante lab) 0.9.0-rc.2 a 0.10.0-rc.1: identidad, turno y ventas pendientes conservados; reinstalacion sin duplicados | I0-I7 aprobados; I8 (cierre forzado, 3 ciclos) falla igual con el instalador anterior |
| Runtime nativo | `cargo test` | 165 aprobadas, 0 fallos, 7 ignoradas |
| Caja con ejecutable real | `till-lab.mjs` sin pasada release; `shell-lab.mjs` | 30/30; 12/12 |
| Android en emulador | `android-lab.mjs` (x86_64) | 12/12 |
| POS y catalogo en PostgreSQL (esquema actual) | `test-commerce-current-schema.mjs` completo | 289/304; fallan 3 suites ajenas a esta entrega (analytics por restriccion `catalog_product_quantity_unit_chk` del esquema copiado, F02-A por permiso de reimpresion, F05-C0 CP4 por correo duplicado de la fixture): no se verificaron contra la base anterior |
| Dominios, host y aislamiento | PostgreSQL 6/6, guardia 7/7, navegador 41/41 | aprobado |
| Integridad apartados/cupos, recuperacion de excedentes, destinatarios de reportes | PostgreSQL y pruebas unitarias | aprobado |
| Documentacion de desarrolladores | `developer-docs.test.js` | al dia, sin cambios requeridos |

## No ejecutado

- Pasada release de los laboratorios anteriores (`target-pos-lab` solo se reconstruyo para el instalador), laboratorio Edge y
  comercio/devolucion con la nueva compilacion: los cambios de esta entrega no tocan esas rutas; se confirmo con las pruebas
  de Cargo y `till-lab`.
- APK arm64 y de release; reproduccion de las 3 suites PostgreSQL fallidas sobre la base anterior.

## Requiere hardware fisico, certificados u propietario (F08)

1. Impresoras, cajones, lectores, basculas y pantallas de cliente reales en Windows y Android.
2. Telefonos y tabletas reales: Keystore con hardware, decodificacion de camara, bateria, reinicios, modo propietario.
3. 72 h reales sin red y 30 dias simulados en Windows y Android.
4. Certificado Authenticode, clave de firma de actualizacion y actualizador firmado; firma del APK y Google Play.
5. DNS real, certificados TLS reales y despliegue del dominio oficial del POS y los subdominios; migraciones reales.
6. Logotipo definitivo de Runly POS; revision de B3-19/S8 (abierto), brecha fiscal CFDI, riesgo de folio tecleado.
7. Publicacion y push: no autorizados; el propietario decide.
