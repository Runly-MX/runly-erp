# Runly POS, Edge y Commerce: auditoría de estado del programa

Fecha: 2026-12-14. Tipo: auditoría de recuperación. No se implementó, publicó ni desplegó nada. Este documento es el único cambio de la sesión.

Leyenda de evidencia: **[E]** verificado por ejecución en esta sesión, **[C]** verificado por inspección de código o de git, **[D]** solo por documentación (no re-verificado).

## 1. Resumen ejecutivo

- El repositorio está limpio y `main` local es igual a `origin/main`. **Todo lo que los informes llaman "local, sin push" ya está en GitHub**, incluidos CP2-A/B/C de F05-C0 y el informe parcial. Esa frase en los documentos está obsoleta. [E]
- El programa llega, con evidencia, hasta **F04-E (Device Hub), F05-B (Ticket Designer) y F05-C0 CP2**. F05-C0 **no está cerrada**; faltan CP0 residual, CP3 (Edge) y CP4 (devoluciones sin conexión, Analytics, rendimiento). [D+C]
- **F05-A (Commerce Analytics), F05-C (promociones/mayoreo), F05-D, F05-E, F05-F, F06 (POS independiente/dominios), F07 y F08 nunca comenzaron**: no hay commit, documento, migración ni código. Los "F05-A/F06/F07" del historial de git son de Runly Bump/Games, ajenos. [C]
- CP2-D (laboratorio integrado) **se ejecutó por primera vez** con Docker operativo y el binario debug compatible. Resultado: **FALLA (14 pasos OK, 3 FAIL, 1 error de laboratorio a mitad)**. Tres de los fallos son defectos del propio laboratorio (selectores y forma de datos), uno es una observación de producto por decidir (reservas de carritos abandonados). No hay evidencia todavía de un defecto de cálculo. La medición de rendimiento release **no se obtuvo** porque el binario release-lab está obsoleto (esquema v17 frente a v18). [E]
- Producción y piloto: **NO APTO**, sin cambios.

## 2. SHA local y remoto

| Referencia | SHA |
|---|---|
| HEAD local (`main`) | `29e35e1af` (2026-12-14, ajuste de UI de Home) |
| `origin/main` (tras `git fetch`) | `29e35e1af` |
| Adelantados/atrasados | 0 / 0 |
| Cambios sin commit al inicio | ninguno |
| Stash | vacío |

Commits del programa verificados dentro de `origin/main`: `0d6ab8cdf` (CP2-A), `972084962` (CP2-B), `c782d2236` (CP2-C), `42b0f250e` (informe CP2), `571ed9d56`, `573dc1ef1`, `baefebca9` (CP1). [E]

Desde `42b0f250e` hay 165 commits; los que tocan áreas del programa (runtime, Edge, comercio) son solo de CI y pruebas del 2026-12-13 (`8e0255715`, `d16824a12`, `69abdffcc`, `5234eeb65`) y de privacidad (`babe1484a`). **No hay avances de F05-C0 posteriores sin documentar.** El resto son MirAI, Home, búsqueda y visor, ajenos a este programa. [C]

Worktrees: `D:/RacoonDevs/_f1c/{base,ctl,fresh,headwt,rb1,rb2}` (HEAD desacoplados, de otra sesión de F1C), `runly-website-registry` y `runly-website-staging-prep` (ramas de Website). Ninguno contiene trabajo del programa POS. No se tocaron. Ramas locales ajenas: website-*, rc/rc1*, design/*, feat/*. [E]

## 3. Estado exacto del proyecto

El programa está parado en F05-C0 CP2, con CP2-D fallando por laboratorio. Hay trabajo de F05-C0 hecho en tres capas:

1. Central en línea (CP1, CP1-V): hecho y verificado en laboratorio con PostgreSQL desechable. [D, ver 6]
2. Runtime nativo y motor autónomo (CP2-A/B): implementado y probado en Rust y PostgreSQL desechable. [D+C]
3. Interfaz POS, báscula y documentos (CP2-C): implementada; **su verificación en binario real nunca había corrido y la primera corrida de esta sesión falló parcialmente** (sección 11).

## 4. Matriz de fases

| Fase | Estado | Evidencia | Notas |
|---|---|---|---|
| F00 auditoría y arquitectura | Implementada (documento) | Plan maestro, 1141 líneas [C] | Base del programa |
| F01 Offline Core (A-E) | Verificada en laboratorio [D] | Anexos 21-25, informes F01A-E | F01-A: ledger sin modo offline real en el host remoto |
| F02 POS autónomo (A-F) | Verificada en laboratorio [D]; RC Windows 0.9.0-rc.1 | Anexos 26-32 | Producción NO APTO |
| F02-E2 devoluciones offline | Verificada en laboratorio [D] | Anexo 31 | Solo piezas enteras |
| F03 Edge (A, B, B2, B3, C, D, E) | Verificada en laboratorio [D] | Anexos 33-38 | B3-19/S8 abierto; instalador sin firmar |
| F04 Device Hub (A-E) | Verificada en laboratorio con simuladores [D] | Anexos 39-44 | Sin hardware físico; Android NO APTO |
| F05-A Commerce Analytics | **No existe** | Sección 10 | Número reservado en el plan |
| F05-B Ticket Designer | Parcial / APTO CON CONDICIONES [D] | Anexo 45 | Pendientes en sección 7 |
| F05-C0 cantidades fraccionarias | **Parcial** | Secciones 7-12 del informe C0 | CP1 y CP2 hechos; CP0, CP3, CP4 pendientes |
| F05-C promociones y mayoreo | Pendiente, sin evidencia de inicio | | |
| F05-D clientes, fidelización, apartados | Pendiente, sin evidencia de inicio | | |
| F05-E restaurantes | Pendiente. Existe lógica de piso/cocina/comandas **anterior al programa** (`pos-floor-*`, `pos-kitchen-*`, `pos-modifier-service`) | | No confundir con F05-E |
| F05-F integración comercial | Pendiente, sin evidencia de inicio | | |
| F06 POS independiente y dominios | Pendiente, sin evidencia (F06-* en git es Bump) | | |
| F07 apps Windows y Android | Windows: RC de F02-F/F03-E existe. Android: solo contratos | `docs/device-hub/CONTRATOS_ANDROID_PENDIENTES.md` | |
| F08 certificación comercial | Pendiente, bloqueada por todas | Plan maestro: 30 días simulados + 72 h sin red | |

## 5. Capacidades funcionales reales

Existentes antes del programa: módulos POS en línea (órdenes, pagos, folios, cocina, piso, citas), catálogo, inventario, importación comercial. [C]

Añadidas por el programa y presentes en código [C]: runtime nativo Rust con SQLite (esquema v18), identidad local con PIN, ventas en efectivo offline con cupos, sincronización comercial con acuses, devoluciones offline por pieza, Edge permanente e híbrido, Device Hub (impresión, cajón, escáner, básculas MT-SICS, pantalla del cliente, etiquetas), Ticket Designer, y en F05-C0: cantidades exactas escala 3, unidades `PIECE/KG/L/M` con mínimo e incremento, pantalla de unidad de venta en el catálogo, cupos fraccionarios `numeric(14,3)`, captura de cantidad y lectura de báscula en el POS.

## 6. Evidencias disponibles

| Hecho | Tipo |
|---|---|
| Estado git, ramas, worktrees, SHAs | [E] |
| Docker responde (`docker version` 29.8.0, `docker ps` con timeout) | [E] |
| Preflight debug: coincide con el árbol (`2db301be3497eefb`, esquema 18, 97 archivos) | [E] |
| Preflight release-lab: **obsoleto** (esquema 17, `2156d25c8ad47b6d`) | [E] |
| Laboratorio CP2-D, solo debug, 50 ventas solicitadas | [E] (sección 11) |
| Rust 146/0/7 ignoradas, vectores 32 iguales en JS y Rust, laboratorio de historia v17 a v18, PostgreSQL de consolidación, catálogo en navegador | [D] (no re-ejecutados) |
| Migración central `20270217...` y `20270218...` validada sobre esquema histórico poblado | [D] |
| Existencia de la migración 018 SQLite y de la columna `quantityContract`/cabecera `x-runly-quantity` | [C] |
| Lab nativo F05-B, F04-E, Edge, etc. | [D] |

No se ejecutaron `cargo test`, `node --test` ni los laboratorios previos. Los resultados "verdes" anteriores se tratan como documentales.

## 7. Implementaciones pendientes

**F05-C0**
- CP3: delegaciones y cupos de Edge a milésimas, contingencia fraccionaria, sincronización Edge-central (bloqueado a propósito: `FRACTIONAL_NOT_AVAILABLE_IN_MODE`). [D+C]
- CP4: devoluciones fraccionarias sin conexión (`FRACTIONAL_REFUND_NOT_AVAILABLE`), Analytics, rendimiento medido. [D]
- Plantilla incompatible con aviso explícito en pantalla. [D]
- Conversión entre unidad comercial y base (contrato futuro). [D]
- CP0 residual de Ticket Designer.

**Ticket Designer (F05-B)**: todos siguen abiertos según el informe F05-B sección 18 y F05-C0 secciones 4/12; **ninguno se cerró dentro de F05-C0**. [D]
- Editor visual en Edge permanente (solo API, sin pantalla).
- Devolución y corte personalizados desde el POS real (cubiertos por vectores y Rust, el laboratorio nativo ejerce solo ventas).
- Impresión de prueba sin cambiar la plantilla activa: la prueba existe como TEST job, pero la medición y el paso del CP0 residual (50 ventas con y sin plantilla) siguen pendientes.
- Comparativa de rendimiento con y sin plantilla: pendiente.
- Versiones históricas ausentes (recuperación): sin evidencia de cierre.
- Sin imágenes por plantilla; sin impresora física certificada.

**Seguridad, distribución y operación (consolidado)**

| Bloqueo | Desarrollo | Piloto | Producción |
|---|---|---|---|
| WebView2 B3-19 / S8 (tráfico de fondo a Microsoft; origen identificado, mitigación demostrada, condición abierta) | Abierto | Bloquea | Bloquea |
| Servicio nativo Windows de Edge | Pendiente (requiere autorización para crear servicios) | Bloquea | Bloquea |
| Instaladores firmados | Pendiente | Bloquea | Bloquea |
| DPAPI entre cuentas, TPM | No probado | Bloquea | Bloquea |
| Instalación limpia en máquina real, red física, hardware físico, estabilidad prolongada | No hecho | Bloquea | Bloquea |
| Android (webview, contratos) | Solo contratos | n/a si piloto solo Windows | Bloquea |
| Consumidores de Device Hub fuera de Runly POS | No hecho | No bloquea piloto POS | Bloquea |
| Certificación metrológica de básculas | No aplica | Bloquea venta por peso real | Bloquea |

## 8. Regresiones y bloqueos

- Sin regresión comprobada por ejecución en esta sesión (no se corrió la suite). Los informes previos reportan edge-pos-lab 48/49 con solo B3-19 abierto. [D]
- Binario release-lab obsoleto: no se puede medir p95 release de venta fraccionaria hasta recompilar. [E]
- Observación de producto o diseño, por decidir (sección 11, hallazgo L4): un carrito abandonado conserva su reserva de cupo.

## 9. Migraciones y distribución

| Elemento | Estado |
|---|---|
| Prisma `20270216000000_pos_receipt_templates` | En el repo; aplicada solo en bases desechables [D] |
| Prisma `20270217000000_commerce_units_exact_quantities` (CP1) | Idem. Validada sobre esquema histórico poblado, no sobre datos reales [D] |
| Prisma `20270218000000_pos_quota_exact_quantities` (CP2-B) | Idem [D] |
| Prisma `20270219000000_home_conversation_shares` | Ajena (Home), la última de la carpeta [C] |
| SQLite 016, 017, 018 | En el árbol; el binario debug las incluye (v18); el release-lab no (v17) [E] |
| Bases compartidas / de desarrollo | **No se aplicó nada en esta sesión.** La base de desarrollo necesita `migrate` según memoria previa |
| Imágenes Docker, instaladores, publicación | Sin evidencia de publicación del trabajo POS/Edge/C0. Los commits sí están en GitHub; las imágenes y el RC de Windows no se verificaron |

## 10. Estado de F05-A (Commerce Analytics)

Búsqueda: mensajes de commit en todas las ramas, `docs/`, rutas de POS (`apps/api/src/routes/pos`), servicios, migraciones y scripts. Resultado:

- No existe `docs/RUNLY_COMMERCE_F05A_ANALYTICS.md`.
- Los anexos 39, 41 y 43 del plan maestro dicen explícitamente que se verificó que no había anexos ni migraciones de F05-A (`F04-D` incluso reservó la migración local 16 tras comprobarlo).
- Las coincidencias de "analytics" en git son de Growth/Website; "F05-A" en commits es Runly Bump (`57fd6823b`).
- El plan maestro (línea 757) define F05a como "costos y reportes en línea", paralelizable con F01. Nunca se inició.

**Conclusión: la fase nunca comenzó.** No hay una sesión paralela con trabajo parcial en este repositorio ni en sus worktrees. El anexo 46 del plan quedó con número "provisional" por esto. Hay tres contratos que F05-A necesitará de C0: cantidades vendidas por unidad, costo por unidad e inventario.

## 11. Estado de CP2-D

**Preparación.** Docker responde. Binario debug verificado por preflight contra el árbol. Release-lab obsoleto, se omitió con `LAB_SKIP_RELEASE=1`. Corrida única, secuencial, sobre PostgreSQL desechable y raíz de laboratorio propia, sin tocar 4010/5173. Cero procesos de OneNote nuevos (Z1 OK). Limpieza del laboratorio hecha por el propio script. [E]

**Resultado** (`F05C0 POS LAB FAILED`, 50 ventas de rendimiento solicitadas pero nunca alcanzadas):

| Paso | Resultado |
|---|---|
| S0, N2, C1-C6, D1-D3, E1 | OK |
| N1 | FAIL |
| D4 | FAIL |
| D5 | FAIL |
| E2 | OK, pero ver L3 |
| E3 en adelante (R1, X1-X4, G1, P1) | **No ejecutados**: error del laboratorio en la línea 177 (el cobro nunca se abrió) |
| Z1 | OK |

**Análisis de los fallos, con archivo responsable:**

- **L1. N1 (laboratorio).** `f05c0-pos-lab.mjs:108-110` busca `i.sku` y `quantityUnit` en el resultado de `local_catalog_search`; el producto sí descargó el catálogo (la fila de captura muestra unidad kg, precio y cupo 5), así que la forma de ese resultado no coincide con lo que el laboratorio asume. Por lo mismo `got('KG-001')` es `undefined` y rompe las líneas 161, 178, 193 y 198. **Causa: laboratorio.** Archivo: `apps/local-runtime/scripts/f05c0-pos-lab.mjs`.
- **L2. D4 (laboratorio).** El producto devuelve `qtyMilli = 850`, importe `76.42` y `qtySource = {kind:'SCALE', simulated:true, readingId, seq, ...}` (`store/cart.rs:390-397`). El laboratorio compara `qtySource === 'SCALE'` (línea 157). **El cálculo es correcto; la aserción está mal.** Debe leer `qtySource.kind`.
- **L3. D5 (laboratorio, parcial).** Los conteos son correctos (1 venta, 1 pago, 1 folio, 1 consumo, 177 ms); solo falló la búsqueda de cupo por L1. Además **E2 pasa de forma vacía**: la expresión `/cupo|disponible|exced/` coincide con la etiqueta fija "Disponible en esta caja", no con un rechazo real, y G1 es `step(..., true, ...)` siempre verde (línea 204; las variables `edge` y `refund` de las líneas 202-203 nunca se evalúan).
- **L4. Observación de producto o laboratorio.** Antes de la venta 2.950 kg el POS mostraba "Disponible en esta caja: 2.1 kg" y no 2.95. El cálculo cuadra con una reserva de 0.850 kg del carrito de C6 que el laboratorio abandona con `window.runlyPos.clear()`, que solo hace `current = null` en la UI (`ui/pos.js:212`) y no descarta el carrito en SQLite. El cobro de 2.950 se rechaza correctamente y el laboratorio muere esperando el cuadro de cobro. **Hay que decidir si un carrito abandonado debe liberar su cupo (diseño) o si el laboratorio debe descartarlo.** No es evidencia de un error de cantidades.
- **L5. Esperas y mediciones que pueden aprobar sin completar la acción:**
  - `f05c0-pos-lab.mjs:30` `until` traga toda excepción y devuelve `null`; `charge()` (línea 76) no comprueba el resultado y mide el tiempo del timeout como si fuera una confirmación.
  - Línea 230: `waitForFunction(... || true)` siempre verdadera; `.catch(() => {})` en "Aplicar peso"; `weightApplyMs` no se afirma.
  - Línea 223 y 232: `.catch(() => {})` en apertura de caja y limpieza.
  - `perfPass` (211-218) no verifica que cada venta se confirmó; un p95 de 300 ms de tiempo vencido pasaría o fallaría por azar.
  - "Sin conexión" se simula con `B.faults.offline = true` en el backend de laboratorio, no cortando la red del proceso.

**Conclusión CP2-D.** El laboratorio **no certifica nada todavía**. Sirve como evidencia parcial de que la captura, los rechazos de mínimo e incremento, el importe 76.42, el rechazo de lectura inestable o vencida y la venta de 0.850 kg ofrecen el comportamiento esperado en el binario real. No hay evidencia de: reinicio con datos intactos, consolidación central desde el binario, idempotencia, rendimiento, ni de las pruebas de Edge. No se modificó ningún archivo del laboratorio ni del producto para obtener una corrida verde.

## 12. Próximos cinco pasos recomendados

1. **Reparar el laboratorio CP2-D (solo `f05c0-pos-lab.mjs`)**: leer `qtySource.kind`, usar la forma real de `local_catalog_search`, afirmar el texto del rechazo en lugar de una etiqueta fija, hacer que `charge()`, `until` y `perfPass` fallen en vez de medir un timeout, quitar `|| true` y `.catch(() => {})` de los pasos críticos, y reemplazar G1 por una aserción real. Decidir L4 antes de tocar el producto.
2. **Recompilar release-lab** (`node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle`) y repetir CP2-D completo, incluidos X1-X4 (consolidación), R1 (reinicio) y p95 de 50 ventas. Con eso se puede cerrar CP2.
3. **Corregir la documentación** (sección 14): secciones 9-10 del informe C0 contradicen la 12, el anexo 46 solo describe CP1 y la frase "sin push" es falsa.
4. **CP3 de F05-C0 (Edge)** y **CP4 (devoluciones fraccionarias offline, documentos, rendimiento)**, solo después de un CP2-D verde. Cerrar CP0 residual de Ticket Designer en el mismo ciclo.
5. **Decidir F05-A**: arrancarla (costos y reportes en línea, que no depende de offline) con spec propio, o reordenar el programa. En paralelo, los bloqueos de piloto: B3-19/S8, firma de instaladores, Edge como servicio nativo y prueba en hardware real.

## 13. Prompt recomendado para retomar

> Retoma F05-C0 en CP2-D. No inicies CP3 ni CP4. Lee `docs/RUNLY_POS_EDGE_COMMERCE_PROJECT_STATUS_AUDIT.md` sección 11. Repara únicamente el laboratorio `apps/local-runtime/scripts/f05c0-pos-lab.mjs`: lee `qtySource.kind`, usa la forma real de `local_catalog_search`, aserta el texto real de rechazo en E2, haz que `charge()`, `until` y `perfPass` fallen cuando la acción no se complete, quita `|| true` y `.catch(() => {})` de los pasos críticos y reemplaza G1. Antes de tocar producto, decide con evidencia si un carrito abandonado debe conservar su reserva de cupo y documenta la decisión. Recompila el release-lab con `build-pos.mjs lab --no-bundle`, ejecuta el laboratorio completo una vez, de forma secuencial y aislada, sin reiniciar Docker ni tocar los servidores 4010/5173, y reporta cada paso con su tipo de evidencia. Si algún paso revela un defecto de producto, documéntalo con su archivo y no lo ocultes. Sin push ni despliegue; commits locales por bloque verificado.

## 14. Propuesta de actualización documental (sin alterar informes históricos)

| Documento | Discrepancia | Propuesta |
|---|---|---|
| Plan maestro, anexo 46 | Describe solo CP1; el informe C0 ya tiene CP2-A/B/C y el catálogo | Añadir un anexo nuevo o nota fechada con CP2 y el estado de CP2-D; no reescribir el texto de CP1 |
| Plan maestro, anexo 46 | "Número provisional: coordinar con F05-A" | Anotar que F05-A no existe (esta auditoría) |
| Informe C0, secciones 9 y 10 | Dicen "CP2 NO INICIADO/NO ENTREGADO" | Nota fechada que remita a la sección 12 (es historia, no borrar) |
| Informe C0, línea 3 y sección 12 | "Sin push" y "commits locales" | Están en `origin/main`; nota fechada |
| Informe C0, sección 12 | "CP2-A/B: APTO en laboratorio" por laboratorios de entornos distintos | Mantener, pero aclarar que no se re-ejecutaron en esta auditoría |
| Plan maestro, anexos 44 y 45 | "todo local" | Nota de que ya están publicados en `origin/main` |
| Memoria del proyecto | Entradas "unpushed" y "local main diverges" | Obsoletas para este programa; actualizar tras confirmar con el propietario |

## 15. Qué no se hizo

No se ejecutaron `cargo test`, `node --test`, los laboratorios F02-F04 ni F05-B. No se compiló nada. No se aplicó ninguna migración a bases compartidas. No se tocaron Docker Desktop, contenedores ajenos, worktrees, TEMP ni servidores de desarrollo. No hay push, PR ni despliegue.

## 16. Nota de seguimiento (2026-12-14): CP2-D cerrado en laboratorio

Esta nota no altera lo anterior. CP2-D se ejecuto con binarios recompilados (buildId `a9a2b16f39caad5b`, esquema 18): 44 pasos OK, 0 FAIL. Los defectos L1-L5 de la seccion 11 eran del laboratorio y se corrigieron; se encontro ademas un defecto real del producto (doble descuento de cupo tras consolidar) y se corrigio con regresion para piezas y medidos. La discrepancia 2.100 vs 2.950 kg era un carrito abandonado en pantalla mas ese defecto; el motor retiene reservas de carritos abiertos por diseno. Rendimiento release: p95 107.9 ms de F8 a venta confirmada (n=50). Regresiones: `cargo test`, JS, PostgreSQL, laboratorios POS/till/receipt/refund/scale/Ticket Designer/commerce/https, build web y lint en verde; edge-pos-lab solo falla B3-19/S8 (abierto). F05-A sigue sin existir. Commits locales sin push: `d2bde26af`, `ad6ff8b50`, `cf2af42b5`, `fa1bbdc7d` y el de esta documentacion; origen en `29e35e1af`. Detalle: `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md` seccion 12.

## 17. Nota de seguimiento (2026-12-15): CP3-C cerrado en laboratorio

Esta nota no altera lo anterior. Desde `da17333b6` hay tres commits locales mas (`5374bdbb4`, `92ea612a6`, `2f8c817f0`, sin push; GitHub reportado en `29e35e1af`). CP3-C0 (concurrencia residual), contingencia fraccionaria en Edge permanente e hibrido con dos Runly POS reales, resultado desconocido y medicion release de 50 ventas de contingencia (p95 15 ms) quedan APTOS EN LABORATORIO; compatibilidad con binario anterior real, documentos fraccionarios bajo Edge/contingencia, recuperacion con ventas de contingencia fraccionaria y mediciones de consolidacion/concurrencia quedan para CP3-D. B3-19/S8 siguen abiertos (la unica falla de `edge-pos-lab`). Produccion, piloto y certificacion fisica: NO APTO. Detalle: `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`, seccion 14.

## 18. Nota de seguimiento (2026-12-15): CP3-D cerrado en laboratorio con condiciones

Esta nota no altera lo anterior. Desde `2b64f342e` hay siete commits locales mas (`a189e2b1c`, `14216f7c9`, `6c6f67383`, `36f7f2006`, `444b43e77`, `d329f7663`, `456450154`), solo en local; GitHub reportado en `29e35e1af`. Recuperacion del Edge con ventas fraccionarias pendientes, transporte con perdida real y un POS antiguo real quedaron ejecutados; Edge y central anteriores reales NO se certificaron; faltan mediciones de interfaz en Edge, concurrencia e impacto de sincronizacion. Un cambio de producto (aviso de diseno incompatible). B3-19/S8 siguen abiertos. Detalle, dictamenes y plan de CP4: `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`, secciones 14b y 15. F05-C0 no esta cerrada; produccion, piloto y certificacion fisica: NO APTO.

## 19. Nota de seguimiento (2026-12-15): CP4 parcial en laboratorio

Devoluciones fraccionarias implementadas en el motor Rust, el Edge (lado registro y central) y la interfaz; verificadas con el binario Windows real en POS autonomo (0.300 kg = 26.97, sucesivas hasta 76.42, consolidacion y existencias exactas) y con Edge real mas cajas sinteticas (permanente e hibrido). Commits locales `28b462c96`, `ceb5a3cff`, `1ce2ab7f6` y siguientes; sin push. Rendimiento release de confirmacion IPC p95 44.3 ms (n=50). Quedan sin verificar: cajas Windows reales bajo Edge, resultados desconocidos con proxy, cupo concedido tras respaldo, ESC/POS y reproduccion historica fiel, latencias desde la interfaz y bajo carga. Detalle y dictamenes: seccion 16 de `RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`. B3-19/S8 siguen abiertos.

## 20. Nota de seguimiento (2026-12-15): cierre final de F05-C0

Commits locales sin push (`2f8d3eb15`, `1d336f386`, `f7b3baea8`, `1b9dcce1f`, `9813d2a9c`); GitHub sigue en `29e35e1af`. Verificado mediante ejecucion: devoluciones entre dos cajas Windows reales en Edge permanente e hibrido (central desconectada y consolidacion), resultados desconocidos de devolucion sobre transporte real con caja sintetica, vectores multi-impuesto Rust/JS y recuperacion con cupo posterior al respaldo (retenido en reconciliacion, sin duplicar efectos). No ejecutado: ESC/POS fraccionario, reimpresion historica tras cambio de plantilla y la corrida integral de rendimiento release. F05-C0 queda APTO CON CONDICIONES en desarrollo y laboratorio; piloto, produccion y certificacion fisica siguen NO APTO. Detalle en la seccion 17 del informe F05-C0.
