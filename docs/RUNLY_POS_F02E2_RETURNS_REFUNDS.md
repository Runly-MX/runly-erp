# Runly POS F02-E2: devoluciones offline, reembolsos y compensación comercial

Fecha: 2026-12-06. SHA inicial: `110f6e25e`. SHA final: el commit que contiene este informe (`git log -1 -- docs/RUNLY_POS_F02E2_RETURNS_REFUNDS.md`).

Commits propios:

| Commit | Contenido |
|---|---|
| `104028632` | Contratos compartidos y vectores JS/Rust/Decimal |
| `630ce5b00` | Motor nativo de devoluciones, esquema local v8 |
| `cdf65c506` | Importación central y migración aditiva |
| `e2ff856a4` | Panel de devolución en la caja, integración ERP y laboratorio de dos cajas |
| `a49504246` | Verificación ERP en stack desechable completo |
| `08d2566a7` | Banco de volumen con devoluciones y opción `LAB_SKIP_RELEASE` |
| `bafc2af87` | Aislamiento entre empresas en la importación |

Entre ellos hay commits ajenos de MirAI (`d058f517a`, `db61929a5`, `9947d77e5`) que no forman parte de la fase.

Restricciones respetadas:

- Sin push, sin despliegue y sin publicar paquetes, imágenes ni instaladores.
- No se tocaron bases reales, VPS ni staging. Las migraciones solo se aplicaron en bases desechables propias.
- No se procesaron reembolsos bancarios.
- Las devoluciones offline **no** están habilitadas en producción: requieren la capacidad `pos.return.create` en el grant del dispositivo y una política de devolución firmada.
- No se relajó TLS ni se debilitó la durabilidad (fsync, sellado y verificaciones intactos).
- Todas las ventas, devoluciones, terminales y empresas de esta fase son **datos sintéticos de laboratorio**.

Leyenda: **Probado** (implementado y probado sobre PostgreSQL real, SQLite real, el binario Windows real y/o un navegador real), **Diseñado**, **Pendiente**, **Bloqueado** (no realizable dentro del alcance autorizado).

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| Autoridad exclusiva de devolución (P0) | APTO | La caja que vendió es la única que puede devolver mientras tenga la autoridad. La instancia rechaza la cotización y la devolución en línea con `REFUND_AUTHORITY_DEVICE` (laboratorio R12, ERP, PG). El vencimiento nunca libera la autoridad. Solo hay dos salidas: la liberación registrada en el diario de la caja o la transferencia auditada de una caja revocada (secciones 3 y 4) |
| Búsqueda de la venta original | APTO | Por folio tecleado o escaneado (HID) y Enter. Una terminal no encuentra las ventas de otra (R7) |
| Cantidades vendidas, devueltas y disponibles | APTO | Límite acumulado persistente por línea en el dispositivo (SQLite) y verificado de nuevo en la instancia (`REFUND_EXCEEDS_QUANTITY`) (Rust, PG, R5) |
| Devoluciones parciales, totales y sucesivas | APTO | Suman exactamente lo cobrado; la venta pasa a `REFUNDED` al quedar completa (R4, R5, R11a, PG) |
| Dinero exacto | APTO | Asignación acumulativa HALF_UP, idéntica en JS, Rust y Decimal (vectores compartidos). La instancia recalcula cada línea y exige igualdad exacta (`REFUND_AMOUNT_MISMATCH`) |
| Política versionada y firmada, supervisor obligatorio | APTO | Ventana, importe máximo, motivos y productos no retornables según la política firmada. El supervisor es siempre distinto del cajero y se valida con su PIN (Rust, PG `SUPERVISOR_MUST_DIFFER`) |
| Solo efectivo | APTO | Tarjeta y transferencia bloqueadas. No sale más efectivo del esperado en caja (`INSUFFICIENT_CASH`) (Rust) |
| Transacción local atómica | APTO | Devolución, folio, salida de efectivo, diario y outbox en una sola transacción. Las fallas inyectadas no dejan nada (Rust, R8b) |
| Idempotencia e incidente por resultado incierto | APTO | Un intento produce una sola devolución aunque se confirme dos veces. El mismo intento con otro contenido es un incidente (R6). Una caída tras el commit exige entrega supervisada (R8a) |
| Destino de la mercancía | APTO | Seis disposiciones. Solo `RESALABLE` reingresa al libro de existencias de la sucursal. El cupo local nunca se recarga (R11c, PG) |
| Folio propio y comprobante | APTO | Folio de la serie del dispositivo. Comprobante de devolución 58/80 mm que dice no ser CFDI, sellado e impreso o exportado con el mismo motor de F02-D |
| Caja y corte | APTO | `REFUND_OUT` por devolución; el efectivo esperado lo resta y el corte lo muestra (R9, R11b). La instancia coteja el número y la suma de devoluciones del cierre |
| Sincronización, dependencias y orden de llegada | APTO | Las devoluciones esperan a su venta y a las devoluciones previas, y la liberación espera a sus devoluciones (PG). Dos cajas entregan a la vez (R10) |
| Conciliación sin vía de escape genérica | APTO | Las devoluciones falsificadas o inconsistentes van a conciliación con un motivo concreto. No hay botón de "forzar" (PG, ERP) |
| Recuperación de una caja revocada con devoluciones | APTO | La devolución hecha tras la revocación llega solo por recuperación supervisada. Queda en `AFTER_REVOCATION` y se importa una sola vez al aceptarla (R15, R16) |
| Interfaz nativa | APTO | Panel F12 operable con teclado, táctil y escáner. Claro y oscuro. Revisión de intentos interrumpidos y de entregas pendientes (laboratorio, capturas) |
| Integración ERP | APTO | Stack desechable completo con autenticación real, roles reales, todas las migraciones, el API y el web del árbol, y navegador real: 15/15 verificaciones (sección 7) |
| Rendimiento | APTO | En release, la devolución confirma en p95 39.1 ms, incluido el PIN del supervisor (objetivo < 300 ms). La cotización tarda 3.9 ms (sección 9) |
| Dos cajas simultáneas | APTO | Dos procesos Windows a la vez, con almacén, perfil WebView2 y puerto propios (R2-3, R10). Cierra la condición 3 de F02-E |
| Volumen y 30 días | APTO CON CONDICIONES | 100 y 1000 ventas con devoluciones: OK. Mes simulado con 156 devoluciones: OK. Es una simulación temporal, no 30 días naturales (sección 10) |
| Aislamiento entre empresas | APTO | Una caja que nombra una venta de otra empresa nunca la toca (PG) |
| Laboratorio HTTPS release | BLOQUEADO | Sin certificado de laboratorio de confianza aislado del equipo; no se relajó TLS (sección 11) |
| Windows | APTO CON CONDICIONES | Binario debug y binario release (medición offline) reales; falta HTTPS release |
| Android | NO APTO | Sin cambios |
| Producción | NO HABILITADO | Sin despliegue; la migración no está aplicada en la base de desarrollo compartida (sección 12) |
| Inicio de F02-F | APTO CON CONDICIONES | Condiciones en la sección 15 |

## 2. Matriz implementado / verificado / pendiente

| Elemento | Implementado | Verificado | Pendiente |
|---|---|---|---|
| Contratos `runly.refund/v1`, `runly.refund-release/v1`, `runly.refund-snapshot/v1`; vectores de dinero | Sí | JS + Rust + Decimal | |
| Esquema local v8: devoluciones, líneas, intentos, entregas y liberaciones; triggers de solo inserción | Sí | Rust (incluida la migración v7 a v8 con datos) | |
| Comandos nativos: cotizar, iniciar intento, devolver, estado, entrega, liberar | Sí | Rust + laboratorio | |
| Panel de devolución (F12) y comprobante | Sí | Laboratorio, capturas claro/oscuro | Impresora física |
| Migración `20270203000000_pos_offline_refunds` (aditiva; checks `NOT VALID`) | Sí | PG sobre datos existentes: no cambia ventas ni reembolsos previos | Aplicación en la base de desarrollo y en staging |
| Importación `REFUND` y `REFUND_RELEASE` | Sí | PG + laboratorio + ERP | |
| Bloqueo de la devolución en línea mientras el dispositivo tiene autoridad | Sí | PG + laboratorio + API con roles | |
| Transferencia auditada (`POST /pos/commercial/sync/orders/:id/refund-authority`, `identity.devices.revoke`) | Sí | PG + navegador (diálogo real) + 403 para un rol sin permiso | |
| Detalle de orden, centro de sincronización y detalle de operación en el ERP | Sí | Navegador real, claro/oscuro, escritorio/móvil | |
| Banco de volumen y mes simulado con devoluciones | Sí | Sección 10 | |
| Laboratorio HTTPS release | | | Bloqueado (sección 11) |
| Devolución con tarjeta o transferencia offline | No (por diseño) | Bloqueo probado | Fuera de alcance |

## 3. Autoridad de devolución

- **Asignación.** La venta importada recibe `refund_authority = DEVICE` cuando el dispositivo tenía la capacidad `pos.return.create` al venderla. Si no la tenía, la columna queda nula: la venta se devuelve solo en línea, y una devolución de ese dispositivo es `REFUND_AUTHORITY_CONFLICT`.
- **Mientras la caja tiene la autoridad.** La cotización y la devolución en línea fallan con `REFUND_AUTHORITY_DEVICE`. El ERP muestra "Devoluciones sólo en su caja", explica por qué y oculta "Devolver".
- **Liberación.** La caja la registra con supervisor en su diario (`REFUND_RELEASE`, con la lista de sus devoluciones). La instancia la aplica solo cuando todas esas devoluciones están importadas. Si falta alguna, espera. Si alguna terminó rechazada o resuelta, va a `REFUND_MISMATCH`. Si hay devoluciones importadas que la caja no declaró, es un conflicto. Tras la liberación, la caja ya no devuelve esa venta (`REFUND_AUTHORITY_RELEASED`). Una devolución posterior del dispositivo (por ejemplo, un respaldo restaurado) es un conflicto y nunca una segunda devolución.
- **Transferencia por un administrador.** Exige todo lo siguiente:
  - el dispositivo no está activo;
  - no hay operaciones pendientes en la bandeja;
  - existe una recuperación importada después de la revocación. Esto se puede omitir solo si la caja se declaró perdida o comprometida y el administrador acepta el riesgo por escrito.
  - una nota de 10 a 500 caracteres.

  Queda en `refund_authority_ref = transfer:<actor>` y en la auditoría `pos.refund.authority.transfer`.
- **Vencimiento.** Nunca prueba que no hubo devolución, así que no libera nada.

## 4. Importación central

- **Integridad del envelope.** Se verifican:
  - el hash sellado;
  - los UUID;
  - que el supervisor sea distinto del operador;
  - que `dependsOn` sea igual a `[sesión, venta]`;
  - el folio y el motivo;
  - que `quotaEffect` sea `NONE`;
  - por línea: unidad, vendido y devuelto antes, y `importe - impuesto = base`;
  - que los totales sean la suma de las líneas;
  - un único pago en efectivo igual al total;
  - el comprobante adjunto: hash, contrato, devolución, venta, folio y total.
- **Bloqueos.** Se toman `refund-order:<empresa>:<orden>`, `receipt:<empresa>` y `order-number:<empresa>`, compartidos con el POS en línea.
- **Línea por línea**, emparejadas por `source_line_id`:
  - Si la instancia tiene menos unidades devueltas que las que declara el dispositivo, la devolución espera (`REFUND_PENDING`); si tiene más, es `REFUND_EXCEEDS_QUANTITY`.
  - El importe se recalcula con la misma función compartida y debe coincidir al centavo.
- **Efectos**, todos en una transacción:
  - `PosRefund` con `source = OFFLINE_DEVICE`, el folio del dispositivo, el motivo y quién autorizó;
  - las líneas con su disposición, y `stock.reverse` solo para `RESALABLE` (clave `refund:<devolución>:<línea>`);
  - el pago de devolución y `REFUND_OUT` en la sesión donde se hizo;
  - la orden con su versión incrementada;
  - el comprobante `REFUND` con el folio y el snapshot del dispositivo.
- **Cortes.** El cierre importado incluye `refundsOut` y `refundsCount`. Las órdenes `REFUNDED` cuentan como vendidas.

## 5. Motor nativo y experiencia del cajero

- **Intentos.** Cada devolución tiene su intento: `refundBegin` y después `refund`. Ante una excepción, la UI consulta `refundStatus` en lugar de repetir la operación.
- **Doble Enter.** Si se confirma dos veces, la segunda llamada repite la respuesta.
- **Caída a mitad de la devolución.**
  - Antes del commit: el intento queda interrumpido y la caja lo cierra con un motivo ("No se devolvió").
  - Después del commit: la devolución existe y la entrega del dinero queda pendiente. Solo un supervisor puede registrarla después de reiniciar (`REFUND_HANDOVER_AFTER_RESTART`), porque nadie sabe si el efectivo salió.
- **Escáner.** Una ráfaga de escáner dentro del panel se ignora para no confirmar por accidente.
- **Selección por línea.** Cada línea tiene la cantidad, un botón "Todo" y su disposición. El motivo sale de la lista de la política.
- **Comprobante.** Se imprime o se previsualiza con el motor de F02-D, en modo AUTO según la impresora.

## 6. Seguridad

- **Cuerpos sellados.** Los cuerpos de las devoluciones están sellados en reposo, igual que las ventas (AES-GCM). Las tablas locales son de solo inserción y los cambios de estado son explícitos.
- **Envelope firmado.** La instancia nunca confía en importes ni en cantidades sin recalcularlos. Un envelope editado y vuelto a sellar sin la firma del dispositivo es rechazado por la prueba de posesión. Uno firmado pero inconsistente va a conciliación.
- **Supervisor.** El PIN del supervisor se verifica en el dispositivo con el KDF de F01. No se debilitó para ganar latencia.
- **Datos personales.** El ERP muestra el nombre del supervisor tomado del comprobante sellado. No se exponen PIN, claves ni montos entregados por el cliente.

## 7. Verificación ERP (`scripts/verify-pos-offline-refunds-erp.mjs`)

- **Entorno.** Stack desechable completo:
  - Supabase propio, con autenticación real;
  - todas las migraciones y la semilla;
  - API y web del árbol en puertos propios, sin tocar 4010/5173;
  - navegador real;
  - roles reales: un administrador, un rol de órdenes sin `identity.devices.revoke` y una supervisora.
- **Datos.** Las ventas y devoluciones offline entran por el importador real, con envelopes de una terminal sintética.
- **Resultado: 15/15.**
  - Importación: 8 aplicadas y la devolución posterior a la liberación queda en `REFUND_AUTHORITY_CONFLICT`. Autoridades: venta A `DEVICE`, venta B `CENTRAL`.
  - API: la cotización en línea responde 409 `REFUND_AUTHORITY_DEVICE`; la transferencia con un rol sin permiso responde 403.
  - Detalle de orden, en claro/escritorio y oscuro/móvil:
    - indicador de autoridad;
    - devolución offline listada con su folio;
    - sin "Devolver";
    - "Transferir autoridad" visible para el administrador;
    - sin desbordamiento horizontal.
  - Diálogo de transferencia real para la venta de una caja robada: pasa a `CENTRAL` con `transfer:<actor>`, queda auditada y aparece "Devolver".
  - Rol de órdenes: ve el indicador pero no la transferencia.
  - Centro de sincronización, en claro/escritorio y oscuro/móvil: lista el conflicto; el detalle muestra la venta original y la partida por nombre ("1 x Taza de barro").
  - Sin errores de página ni respuestas 5xx.
- **Hallazgo corregido.** El detalle de la operación mostraba el UUID de la línea y un sufijo del ID del supervisor. Ahora toma el nombre de la partida y del supervisor del comprobante sellado adjunto (`CommerceOpDialog.jsx`).
- **Nota de entorno.** El `loginPage` del fixture compartido de bookings busca un botón con un texto anterior ("Acceder al sistema"; hoy dice "Iniciar sesión"). El script usa su propio inicio de sesión equivalente y no modifica el fixture ajeno.

## 8. Laboratorio integrado (`apps/local-runtime/scripts/refund-lab.mjs`)

Backend real sobre PostgreSQL desechable y dos procesos del binario Windows a la vez. Resultado: **REFUND LAB OK**.

| Paso | Qué prueba |
|---|---|
| S0 | Preparación |
| R1 | Aprovisionamiento con política firmada, en las dos cajas |
| R2-3 | Dos procesos simultáneos que venden offline |
| R4 | Devolución desde la UI nativa |
| R5 | Devolución sucesiva hasta completar la venta |
| R6 | Doble Enter |
| R7 | Autoridad exclusiva frente a la otra caja |
| R8a, R8b | Caídas después y antes del commit |
| R9 | Corte |
| R10 | Entrega simultánea de las dos cajas |
| R11a-c | Estados de las órdenes, efectivo y existencias en el ERP |
| R12 | Bloqueo de la devolución en línea |
| R13 | Liberación |
| R14 | Latencia en debug |
| P1 | Latencia en release |
| R15 | Devolución posterior a la revocación, por recuperación |
| R16 | Reenvío idéntico sin efectos |

Las líneas `EVAL:Error: Target page ... closed` de R8 son esperadas: el proceso se mata a propósito. El aislamiento entre empresas se probó en PostgreSQL. El laboratorio no lo repite.

El encargo pedía un laboratorio de 28 pasos. Este tiene 21 pasos reportados, agrupados como en la tabla; el resto de los puntos del encargo está cubierto por la suite PG (sección 13) y la verificación ERP (sección 7).

## 9. Rendimiento (medido)

| Medición | Debug (n=15) | Release (n=30) |
|---|---|---|
| Confirmación de cobro | p50 8.2 / p95 10.8 ms | p50 4.9 / p95 5.5 ms |
| Cotización de devolución | | p50 3.2 / p95 3.9 ms |
| Confirmación de devolución, con el PIN del supervisor | p50 406 / p95 420.9 ms | p50 37.2 / p95 39.1 ms |
| Verificación del PIN sola | | 34 ms |

- **Origen del tiempo de la devolución.** Lo domina el KDF del PIN del supervisor: es deliberado y no se cambió. Sin el PIN quedan unos 5 ms, el mismo orden que el cobro.
- **Medición release.** Usa un binario con identificador propio (`mx.runly.local-runtime.f02e2-lab`), compilado en `target-pos-f02e2`. Se midió offline. Su carpeta de datos se crea y se borra en el mismo laboratorio.
- **Comparación con F02-E.** Estas cifras no son comparables con las de cobro de F02-E (111-135 ms): allá se medía el flujo completo de la venta en la página, aquí la confirmación.

## 10. Volumen y simulación de 30 días (`scripts/bench-pos-commerce-sync.mjs`, `BENCH_TIERS=100,1000`)

Cada décima venta recibe una devolución parcial: efectivo, con supervisor, alternando `RESALABLE` y `DAMAGED`.

| Escenario | Operaciones | Resultado | Rendimiento |
|---|---|---|---|
| V100 | 114 | 10/10 devoluciones importadas una vez con su `REFUND_OUT` | 19.9 op/s |
| V1000 | 1124 | 100/100 | 21.6 op/s; lote p50 9.2 s (200 op) |
| Mes simulado (M1-M4) | 1861 (1625 ventas) | 156/156 | 30.3 op/s |

- En los dos niveles de volumen, la venta en línea del mismo producto nunca falló durante la importación.
- En el mes simulado, los precios históricos se conservan, y una operación de hace 41 días repite su respuesta.
- La tasa queda en el rango de F02-E (23-28 op/s). Las devoluciones no la degradan de forma medible.

## 11. Laboratorio HTTPS release: evaluado, bloqueado

- **Requisito.** El binario release exige HTTPS hacia la instancia.
- **Por qué no se hizo.** Probarlo de forma honesta requiere un certificado de laboratorio en el que el binario confíe. Hay dos formas, y ninguna está autorizada:
  - instalar una CA en el almacén de confianza de Windows, lo que modifica los controles de confianza del equipo;
  - añadir al release una vía de confianza alternativa, lo que relaja TLS.
- **Qué no se hizo.** No se usó `accept-invalid-certs` ni ninguna excepción.
- **Qué sí corrió en release.** La devolución y el cobro, offline (sección 9).
- **Condición.** Queda como condición de F02-F: una máquina o VM de laboratorio dedicada con su propia CA, o un endpoint de staging con certificado público, previa autorización.

## 12. Migraciones y base de desarrollo

- **Instancia: `20270203000000_pos_offline_refunds`.** Es aditiva.
  - Las columnas nuevas tienen valores por omisión o admiten nulos.
  - Los nuevos checks son `NOT VALID`: no revalidan filas antiguas.
  - Los índices únicos son parciales.
  - Se probó sobre una base con datos de versiones previas: no cambian los reembolsos existentes, todos quedan `ONLINE` y ninguna orden recibe autoridad inventada.
- **Deriva.** La deriva contra el esquema Prisma son 16 sentencias, todas de `chat_mirai_run`. Es ajena a esta fase.
- **Base de desarrollo compartida.** **No** se aplicó la migración, tal como lo pide el encargo. Hasta aplicarla con autorización, el POS en línea de esa base no tiene las columnas nuevas. Se aplica con `pnpm db:migrate`.
- **Local: esquema SQLite v8.** Migración probada desde v7 con ventas (Rust) y desde v5/v6 en la suite de sincronización.

## 13. Pruebas y regresiones

| Suite | Resultado |
|---|---|
| Rust: `cargo test` completo (incluye 8 pruebas nuevas en `tests/refund.rs` y las actualizaciones de `store`, `till` y `commerce_sync`) | En verde |
| PostgreSQL: `node scripts/test-pos-commercial-postgres.mjs` (incluye 4 pruebas nuevas en `pos-commerce-refunds-postgres.test.js`) | 27/27 |
| Unitarias: `packages/local-identity` y `apps/api/src/routes/pos` | 119/119 |
| Verificación ERP | 15/15 |
| Laboratorios `refund-lab` y `pos-lab` | OK |
| `commerce-lab` (su cierre incluye ahora `refundsOut`) | OK |
| `till-lab` y `receipt-lab` | OK, con `LAB_SKIP_RELEASE=1` (ver abajo) |
| Banco de volumen | OK |
| ESLint sobre los archivos cambiados | Limpio |
| Build web | OK: `vite build` de `apps/desktop`, y de nuevo dentro del stack ERP |

- **Por qué `LAB_SKIP_RELEASE=1`.** La carpeta `%LOCALAPPDATA%\mx.runly.local-runtime.f02c-lab` existe desde las 14:08 y no es de esta fase. Los dos laboratorios se niegan, con razón, a sobrescribirla. La opción salta solo su pase release y nunca toca esa carpeta. La carpeta sigue intacta.
- **Pruebas frente a lo pedido.** El encargo pedía 55 pruebas. Esta fase añade 8 pruebas Rust, 4 pruebas PG con varias aserciones cada una, 15 verificaciones ERP, 21 pasos de laboratorio y 7 comprobaciones de volumen. Se reportan las cantidades reales; no se rellenaron hasta 55.

## 14. Riesgos residuales y bloqueos

1. **HTTPS release sin probar** (sección 11).
2. **Migración sin aplicar** en la base de desarrollo compartida y en staging.
3. **Cajas sin la capacidad al vender.** Sus ventas no tienen autoridad de dispositivo y solo se devuelven en línea. Si se activa la capacidad después, las ventas previas siguen así; es intencional.
4. **Transferencia sin recuperación de una caja perdida.** Las devoluciones que esa caja haya hecho y que lleguen después son conflictos graves, nunca dinero doble. El riesgo aceptado queda en la nota auditada.
5. **Regla de la devolución en línea.** Asigna importes con su propia regla, preexistente. Una misma orden no mezcla ambos caminos mientras el dispositivo tenga la autoridad, y tras la liberación el dispositivo ya no devuelve. Unificar la regla queda fuera de alcance.
6. **Operador no cotejado** contra los usuarios del grant en la instancia (heredado de F02-E, riesgo 3).
7. **Sin impresora física** (heredado).
8. **Simulación temporal**, no 30 días naturales.
9. **Bloqueo de distribución heredado:** `notes-storage-gate`, que corresponde a `infra/installer`.

### Matriz de bloqueos de distribución

| Bloqueo | Afecta | Estado | Responsable |
|---|---|---|---|
| `notes-storage-gate` | Instalador externo | Abierto (heredado) | Dueño de `infra/installer` |
| Laboratorio HTTPS release | Runtime POS en Windows | Bloqueado (sin certificado de laboratorio autorizado) | Autorización del dueño |
| Migración `20270203000000` en staging | ERP | Pendiente de autorización | Dueño |
| Impresora física | Comprobantes | Pendiente | QA con hardware |
| Android | POS móvil | No apto | Fase futura |
| Habilitación en producción | Todo el cobro y devolución offline | Deshabilitado | Decisión del dueño |

## 15. Condiciones para iniciar F02-F

1. Laboratorio HTTPS release con una CA de laboratorio aislada (sección 11).
2. Migraciones de F02-E y F02-E2 aplicadas en una base de staging autorizada, y la verificación ERP repetida con esos datos.
3. Decisión sobre el cotejo de operadores (riesgo 6) y sobre el secreto de recuperación (F02-E, riesgo 2).
4. `notes-storage-gate` resuelto antes de cualquier distribución.

La condición 3 de F02-E (dos binarios simultáneos) quedó cumplida en esta fase. F02-F no se inició.

## 16. Archivos

- **Local:**
  - `apps/local-runtime/src-tauri/src/store/{refund.rs, sql/008_refunds.sql, sale.rs, till.rs, commerce_sync.rs, docs.rs, migrations.rs, mod.rs}`
  - `src/{pos.rs, commands.rs}`
  - `tests/{refund.rs, store.rs, commerce_sync.rs}`
  - `ui/{refund.js, till.js, docs.js, index.html}`
  - `scripts/{refund-lab.mjs, till-lab.mjs, receipt-lab.mjs}`
- **Instancia:**
  - `prisma/migrations/20270203000000_pos_offline_refunds/`, `prisma/schema.prisma`
  - `apps/api/src/routes/pos/{pos-commerce-refund-import.js, pos-commerce-import-service.js, pos-commerce-reconciliation-service.js, pos-commercial-routes.js, pos-refund-service.js, pos-refund-quote-service.js}`
  - `__fixtures__/offline-terminal.js`, `__tests__/pos-commerce-refunds-postgres.test.js`
  - `apps/api/scripts/offline-real-backend.mjs`
- **ERP:**
  - `apps/desktop/src/modules/runly.pos/retail/components/OrderDetailDialog.jsx`
  - `apps/desktop/src/modules/runly.identity/screens/{CommerceOpDialog.jsx, commerceSyncShared.jsx}`
  - `packages/sdk/src/domains/pos-commercial.js`
- **Verificación:** `scripts/{verify-pos-offline-refunds-erp.mjs, bench-pos-commerce-sync.mjs, test-pos-commercial-postgres.mjs}`
