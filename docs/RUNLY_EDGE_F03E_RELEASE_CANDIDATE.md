# Runly Edge F03-E: candidata de liberación, instalación nativa, seguridad y preparación de producto

Fecha: 2026-12-10. SHA inicial: `f7c86fb49a9875ce3dc3074c9963d57438aa2bc5`.

Documentos relacionados:

- `docs/RUNLY_EDGE_RUNBOOKS.md`, sección 7;
- `docs/RUNLY_EDGE_WINDOWS_GUIDES.md`;
- `docs/RUNLY_EDGE_PILOT_CHECKLIST.md`;
- `docs/RUNLY_F04_DEVICE_HUB_SPEC.md`;
- plan maestro, anexo 38.

Todo se ejecutó en un solo equipo de desarrollo, con identidad de laboratorio (`mx.runly.edge.lab`) y directorios desechables. No se hizo push, no se desplegó, no se publicaron instaladores ni imágenes, no se tocaron VPS ni bases compartidas, no se crearon cuentas de Windows ni servicios y no se instalaron certificados globales.

## 1. Commits

| Commit | Punto de control | Contenido |
|---|---|---|
| `6e3c66524` | CP0 | Integridad y seguridad: auditoría de superficie, endurecimiento y `verify-edge-f03e-cp0` |
| `c6aab0baa` | CP1 | Distribución nativa Windows: host de servicio, PostgreSQL 18 propio, cadena de migraciones real con capa de compatibilidad, asistente de configuración, instalador NSIS de laboratorio con respaldo verificado previo a la actualización; `edge-install-lab` 11/11 |
| `6073b50a3` | CP2 | Centro de administración en siete áreas, respaldos/estado/diagnóstico desde el host, contingencia de caja que conserva el resultado; `edge-admin-center-lab` 6/6 |
| (este cierre) | CP3 | Pruebas ajustadas a las áreas de CP2, sonda WebView2, guías, lista piloto, especificación F04 y este documento |

## 2. Artefactos locales (no publicados)

Construidos desde el árbol de `07c933fe2`. El único commit entre `6073b50a3` y ese árbol es de documentación de otra sesión, así que el código del Edge es el de CP2.

| Artefacto | Bytes | SHA-256 |
|---|---|---|
| `RunlyEdge-Lab-Setup-0.1.0-rc.1.exe` (LZMA sólido) | 92 490 172 | `84ce16ffe52db7754c0bb8bab7d51852a77363d9fa6388ac5d8fd668758593ec` |
| `RunlyEdge-Lab-Setup-0.1.0-rc.2.exe` (zlib, migración de sondeo) | 170 525 064 | `183d6976ff5d41ddcb3496c567fd88f4952ad34d8dc53f3db44bdb1736b9230e` |
| `RunlyEdge-Lab-Setup-0.1.0-rc.3-lab-bad.exe` (zlib, migración fallida a propósito) | 170 525 382 | `a5feb78dac9db672d8ab429309050d9cb0595a656f8d40ee9f3a0cb5eb325366` |
| `RunlyEdge/manifest.json` de rc.1 (SHA-256 por archivo) | — | `aa7d8e7e29393da9a419aff51b6306f5a1d487b4fd77877244f33a1ba3606083` |
| Caja de laboratorio `target-pos/debug/runly_local_runtime.exe` | — | `65abe8eef08b4902210682a6db15b1a12508bcc49ec1d1a6d977ae34d19ac97b` |
| Caja `target-pos-lab/release/runly_local_runtime.exe` (sonda WebView2) | — | `128b069f8e2331e1115df86b8551b9ba8d194fd5975f9dbc6ca876abadc9cd71` |

- La distribución rc.1 tiene 9658 archivos y 537,6 MB.
- Ubicación: `.artifacts/f03e-dist/`, ignorada por git.
- rc.2 y rc.3 solo existen para probar la actualización y el fallo de migración; no son candidatas.
- Ningún instalador está firmado.

## 3. Equipo de medición

- Intel i7-13620H (10 núcleos, 16 hilos), 31,6 GB de RAM, SSD NVMe.
- Windows 11 Home compilación 26300.
- Todo en loopback; las mediciones no incluyen LAN real.

## 4. Recorridos finales sobre la instalación real

| Recorrido | Script | Resultado | Métricas principales |
|---|---|---|---|
| A. Instalación, arranque, configuración, venta, paro/reinicio/caída, respaldo, actualización rc.1→rc.2, migración fallida, desinstalación y restauración | `edge-install-lab.mjs` | 11/11 PASS | instalación 16,9 s; primer arranque 5,3 s; identidad 10,0 s; Edge tras configurar 1,7 s; venta 126–188 ms; paro 3,3 s; reinicio 3,8 s; recuperación tras caída 3,1 s; respaldo 365 KB en 2,7 s; actualización 18,8 s + arranque 7,6 s; restauración por asistente 7,5 s, en servicio 9,9 s |
| B. Centro de administración (siete áreas, respaldos, estado, diagnóstico, contingencia de caja) | `edge-admin-center-lab.mjs` | 6/6 PASS | — |
| C. Edge permanente sin nube, dos cajas, contingencia, respaldos, restauración | `verify-edge-permanent` (F03-D) | 21/21 PASS | arranque 991 ms; respaldo 211 585 B en 699 ms; RTO restauración 2434 ms, servicio 3074 ms; RPO 0 operaciones de caja perdidas |
| D. Edge híbrido, central caída, delegación, restauración híbrida | `verify-edge-hybrid` (F03-C/D) | 15/15 PASS | confirmación de caja p50 99 ms, p95 109 ms (n = 15); RTO híbrido 3616 ms |

Los recorridos C y D usan el servidor Edge del árbol fuente, no el instalado. La instalación real se acredita con A y B, que usan el instalador NSIS en modo silencioso y no ejecutan el binario a mano.

## 5. Regresiones

Lote `.artifacts/f03e-regress/` (resumen en `summary.txt`, un log por elemento).

| Elemento | Resultado |
|---|---|
| Construcción rc.1 / rc.2 / rc.3 | OK |
| `cargo build` de la caja (`target-pos`, debug) | OK |
| Pruebas unitarias JS del Edge e identidad local | 50/50 |
| Pruebas Rust de la caja | 88 pasan, 5 ignoradas, 0 fallan |
| SDK | 105/105 |
| `verify-edge-service`, `-commerce`, `-events`, `-central`, `-f03d-cp0`, `-f03e-cp0`, `-central-panel` | OK (13, 20, 8, 12, 11, 12 y 9 comprobaciones) |
| `verify-edge-multi` | primera corrida FAIL (prueba desactualizada); segunda corrida PASS |
| `pos-lab`, `till-lab`, `receipt-lab`, `commerce-lab`, `refund-lab` | OK (57, 31, 21, 23 y 21) |
| `edge-pos-lab` | primera corrida FAIL (prueba desactualizada); segunda corrida 48 OK, 1 FAIL (B3-19) |
| `edge-lab` (incluye S8) | PASS |
| `pnpm lint` | OK |
| Construcción web de escritorio | OK (la primera llamada del lote usaba un nombre de script inexistente en la raíz; se repitió con `pnpm --filter ./apps/desktop build:web`) |

Fallos de la primera corrida, ambos causados por CP2 y no por el producto:

- `verify-edge-multi` esperaba la sección de sincronización visible justo después del inicio de sesión.
- `edge-pos-lab` esperaba `#workspace` visible tras iniciar sesión y la tabla de terminales sin cambiar de área.

Desde CP2, el centro de administración abre en Inicio y cada sección vive en su área. Las dos pruebas ahora eligen el área (Comercio, Terminales o Sincronización) antes de esperar. No se relajó ninguna comprobación.

Segunda corrida tras el ajuste:

- `verify-edge-multi`: PASS (12 comprobaciones).
- `edge-pos-lab`: 48 OK, 1 FAIL. El FAIL es B3-19: el censo final encontró una conexión `Established` de `msedgewebview2.exe` al puerto 443 de una dirección IPv6 de Microsoft. Es el mismo resultado que en F03-D. La condición sigue abierta y no se reinterpreta (sección 7).

## 6. Seguridad

| Comprobación | Evidencia | Estado |
|---|---|---|
| PostgreSQL propio solo en 127.0.0.1, autenticación scram, sin `trust` | I2 | Verificado |
| Contraseña de PostgreSQL y claves del Edge protegidas con DPAPI de la cuenta que instala | I2, I4 | Verificado en una sola cuenta |
| Administración local: enlace con token → cookie HttpOnly; sin cookie 401, token falsificado 403 | I3 | Verificado |
| Proxy del host al Edge sobre HTTPS anclado a la CA del Edge | I4 | Verificado |
| Restauración solo con la clave de recuperación; ruta de respaldo fuera del directorio rechazada | I6, R1 | Verificado |
| Migración fallida bloquea: Edge no arranca, caja no confirma ventas | U3 | Verificado |
| Esquema más nuevo que el binario: `SCHEMA_TOO_NEW` | `runly-edge.mjs` | **Implementado, sin prueba dedicada en el host** (la caja sí lo prueba en `tests/store.rs`) |
| Superficie, cabeceras, límites y mensajes sin secretos | `verify-edge-f03e-cp0` | Verificado |
| DPAPI entre cuentas o con TPM | — | **No probado.** No se crearon cuentas de Windows. |
| Modo servicio de Windows (SCM, LocalService) | — | **No implementado ni probado.** No se instalan servicios en el equipo principal. |
| Firma de código y SmartScreen | — | **No disponible.** Instalador sin firmar. |

## 7. Investigación acotada de WebView2 (B3-19 / S8)

Sonda: `apps/local-runtime/scripts/webview2-egress-probe.mjs`. Evidencia: `.artifacts/f03e-wv2-28924-8fce886f/webview2-egress.json`.

Método:

- la caja de laboratorio se queda inactiva 90 s detrás de un proxy local que deniega todo;
- se registran los CONNECT que recibe el proxy;
- se hace un censo de conexiones del proceso y de sus hijos `msedgewebview2.exe`;
- se repite con argumentos de endurecimiento.

| Variante | CONNECT denegados por el proxy | Conexiones externas directas |
|---|---|---|
| Laboratorio (sin argumentos) | `config.edge.skype.com:443` (2), `edge.microsoft.com:443` (1) | ninguna |
| Endurecida (`--disable-background-networking --disable-component-update --disable-domain-reliability --no-pings --disable-sync --disable-features=…` y `--dns-over-https-mode=off`) | ninguno | ninguna |

Dictámenes separados:

- **Origen de B3-19: IDENTIFICADO.** Son tráfico de fondo de WebView2 (configuración y experimentación de Edge, componentes) y no del código de Runly.
- **Mitigación por argumentos: DEMOSTRADA EN SONDA, NO INTEGRADA.** La caja no pasa estos argumentos en producción. Integrarlos exige pruebas propias de impresión, PDF y vista previa, y queda fuera de F03-E.
- **B3-19 en esta corrida: FAIL** (`edge-pos-lab`, conexión establecida de WebView2 a Microsoft).
- **S8 en esta corrida: PASS** (`external=[]`, seis conexiones, todas en loopback). En F03-D, S8 y B3-19 fallaron. El resultado depende de cuándo WebView2 decide contactar a Microsoft dentro de la ventana del censo, así que un PASS aislado **no cierra** S8.
- **B3-19 / S8 como condición: ABIERTA.** Se cierra cuando la caja lance WebView2 con los argumentos y el censo dé cero conexiones externas en varias corridas.

## 8. Riesgos residuales

| ID | Riesgo | Mitigación actual |
|---|---|---|
| E-R1 | DPAPI ligado a la cuenta que instala: otra cuenta o un perfil reconstruido no descifra las claves | Restauración desde respaldo con clave de recuperación (R1) |
| E-R2 | Sin modo servicio de Windows: el host corre como proceso de la sesión del usuario | Arranque manual o tarea del usuario; guía lo explica |
| E-R3 | Instalador sin firmar | Solo laboratorio; firma antes de cualquier piloto |
| E-R4 | En el laboratorio los respaldos están en el mismo disco | La guía exige medio externo; la lista piloto lo verifica |
| E-R5 | Edge en loopback en los laboratorios; LAN real sin probar | Fijación de CA ya probada; falta red física |
| E-R6 | Ventana de reloj ±5 min y cuarentena basada en el reloj de la caja | Heredado de F03-D |
| E-R7 | Caja perdida antes de entregar ventas = pérdida potencial | Contingencia acotada por cupo; heredado |
| E-R8 | Clave antigua robada antes de la rotación | Rotación en restauración; heredado |
| E-R9 | Distribución de 538 MB y dependencias de la CLI de Prisma sin optimizar | Aceptado para laboratorio |
| E-R10 | B3-19 / S8 abiertos | Sección 7 |

## 9. Pruebas omitidas

- Segunda cuenta de Windows, TPM, modo servicio: requieren autorización para crear cuentas o servicios.
- Red física, dos equipos, impresoras térmicas reales, cajón y lectores: no hay hardware ni equipos remotos autorizados.
- Instalación en Windows 10 o en equipo limpio sin herramientas de desarrollo.
- Firma de código y SmartScreen.
- Pruebas largas de estabilidad (días) y de disco lleno en el equipo real.

## 10. Condiciones de distribución

Antes de entregar a un piloto, todas deben cumplirse:

1. instalador firmado;
2. modo servicio implementado y probado en una cuenta dedicada;
3. prueba en dos equipos sobre LAN real con hardware de punto de venta;
4. B3-19 / S8 cerrados con argumentos integrados y censo repetido;
5. respaldo a medio externo verificado;
6. `docs/RUNLY_EDGE_PILOT_CHECKLIST.md` completa con evidencia.

## 11. Dictámenes por elemento

| Elemento | Dictamen |
|---|---|
| CP0 integridad y seguridad | APTO |
| Instalador NSIS de laboratorio (instalar, actualizar, abortar, desinstalar) | APTO PARA LABORATORIO |
| Host de servicio y PostgreSQL propio | APTO PARA LABORATORIO |
| Cadena de migraciones y bloqueo por fallo | APTO |
| Respaldos y restauración nativos | APTO PARA LABORATORIO |
| Centro de administración | APTO CON CONDICIONES (sin QA en pantalla táctil ni accesibilidad formal) |
| Contingencia de caja | APTO (heredado de F03-D más la corrección de mensajes) |
| DPAPI entre cuentas / TPM | NO PROBADO |
| Modo servicio de Windows | NO IMPLEMENTADO |
| B3-19 / S8 | ABIERTO (origen identificado, mitigación demostrada) |
| Especificación F04 Device Hub | ENTREGADA (sin implementación) |

## 12. Dictámenes globales

| # | Dictamen | Valor |
|---|---|---|
| 1 | Cierre de F03-E | APTO CON CONDICIONES |
| 2 | Candidata de liberación del Edge para laboratorio | APTO |
| 3 | Instalación nativa en Windows | APTO PARA LABORATORIO |
| 4 | Seguridad del producto | APTO CON CONDICIONES (DPAPI entre cuentas, servicio, firma) |
| 5 | Piloto controlado | NO APTO hasta cumplir la sección 10 |
| 6 | Inicio de F04 | APTO CON CONDICIONES, solo con autorización |
| 7 | Producción | **NO APTO** |
