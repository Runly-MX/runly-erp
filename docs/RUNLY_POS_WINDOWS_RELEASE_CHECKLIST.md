# Runly POS Windows: lista de verificación de una versión candidata

Para quien construye y aprueba una candidata de Runly POS para Windows. Cada casilla se marca solo con evidencia (`Verified: AAAA-MM-DD (...)`). El estado de `0.9.0-rc.1` está en `docs/RUNLY_POS_F02F_WINDOWS_RELEASE_CANDIDATE.md`.

## 1. Construcción

- [ ] Árbol limpio en el commit de la versión (`git status` sin cambios en `apps/local-runtime`).
- [ ] `cargo test` del runtime con `RUNLY_LR_APP_ID=runly.pos`: todo en verde.
- [ ] `node apps/local-runtime/scripts/build-pos.mjs product --version <v>`:
  - termina sin error;
  - el escaneo de cadenas de laboratorio pasa (`labOverridesScan: passed`);
  - `artifacts.json` tiene `dirty: false` y el commit esperado.
- [ ] `node apps/local-runtime/scripts/build-pos.mjs lab --version <v>`, solo para los laboratorios. Nunca se entrega.
- [ ] Identificadores: producto `mx.runly.pos` / "Runly POS"; laboratorio `mx.runly.pos.lab` / "Runly POS LAB". Nunca se mezclan.
- [ ] La UI de producto (`ui-dist`) no contiene `devmain`, `prep` ni textos de laboratorio.

## 2. Cadena de suministro

- [ ] Consulta OSV del `Cargo.lock` (comando en el informe F02-F, sección de dependencias). Cada aviso queda corregido, o justificado como no aplicable o aceptado.
- [ ] Sin actualizaciones masivas: solo parches semver de dependencias con aviso aplicable.
- [ ] SHA-256 del instalador y del ejecutable publicados junto con la versión.
- [ ] **Firma Authenticode** del ejecutable y del instalador con el certificado de la organización. Pendiente: hoy las candidatas son `signed: false`.
- [ ] **Firma de actualizaciones** (contrato futuro; no hay actualizador automático en esta fase).

## 3. Laboratorios obligatorios (sobre los binarios finales)

| Laboratorio | Comando | Criterio |
|---|---|---|
| HTTPS release | `node apps/local-runtime/scripts/https-lab.mjs` | `RESULT: PASS` |
| Instalación y actualización | `node apps/local-runtime/scripts/install-lab.mjs` | `RESULT: PASS` |
| Caja | `node apps/local-runtime/scripts/till-lab.mjs` | 0 FAIL, con pase release |
| Comprobantes | `node apps/local-runtime/scripts/receipt-lab.mjs` | 0 FAIL, con pase release |
| Devoluciones (dos cajas) | `node apps/local-runtime/scripts/refund-lab.mjs` | 0 FAIL, con pase release |
| Migraciones centrales | `node scripts/verify-pos-migrations-upgrade.mjs` | `RESULT: PASS` |
| Compatibilidad ERP | `node scripts/verify-pos-compat-erp.mjs` | todas PASS |
| ERP devoluciones | `node scripts/verify-pos-offline-refunds-erp.mjs` | todas PASS |

`LAB_SKIP_RELEASE=1` es una corrida **parcial** y nunca cuenta como aprobada.

## 4. Seguridad

- [ ] Producto: solo HTTPS y raíces públicas. Rechaza certificado autofirmado y nombre de host incorrecto (`TLS_CERTIFICATE_REJECTED`).
- [ ] Producto: ignora `RUNLY_LR_DATA_DIR` y `RUNLY_LR_LAB_CA_PEM` (H14, H15 del laboratorio HTTPS).
- [ ] Ningún PIN, contraseña ni token en los archivos de datos (H13b).
- [ ] El informe de diagnóstico no contiene PIN, contraseñas, tokens, nombres ni identificadores completos (H12).
- [ ] La desinstalación conserva `%LOCALAPPDATA%\mx.runly.pos` (I6).
- [ ] Clave de firma de la instancia en el almacén de secretos (`RUNLY_OFFLINE_SIGNING_KEY`), nunca en `instance_config`.

## 5. Experiencia

- [ ] Asistente y pantalla de venta sin desbordamiento horizontal en 1024x768, 1280x720, 1366x768 y 1920x1080, al 100/125/150 % y en claro y oscuro (H5b, H9c; emulado).
- [ ] Revisión manual en un equipo real con escalado de Windows al 125 % y 150 %.
- [ ] Teclado (F2-F12, Enter, Esc), táctil y escáner HID en hardware real.

## 6. Instancia

- [ ] `GET /pos-compat` responde `ok: true` en la instancia del piloto.
- [ ] Migraciones aplicadas con el procedimiento de `docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md`, con respaldo previo.

## 7. Decisión

- [ ] Informe de la versión con dictámenes por área y dictámenes globales.
- [ ] Aprobación explícita del dueño para cada paso: piloto, staging, producción, distribución pública.
