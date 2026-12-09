# Runly Edge F03-B: autoridad comercial compartida (informe de cierre PARCIAL)

Fecha: 2026-12-07. SHA inicial: `d418c9d98`. Commit propio: `1d35edd4a`.

**Alcance real de esta entrega.** Se implementó y verificó el lado servidor del motor comercial compartido (Edge permanente) contra un proceso Edge real y PostgreSQL 18 desechable, con cajas sintéticas que construyen los mismos sobres que el runtime Rust. **El runtime Windows (Rust) no se modificó**: las dos cajas Windows reales todavía no pueden vender mercancía con inventario a través de un Edge. Por eso el criterio de cierre principal del encargo ("dos cajas Windows independientes venden y devuelven") **NO se cumple**. Todo lo demás se declara abajo con su estado.

## 1. Decisión de arquitectura

No se construyó un tercer motor comercial. El Edge monta el mismo servicio de importación comercial de F02-E/F02-E2 (`pos-commerce-import-service.js`) con una opción `sharedStock`:

- Sin cupos por caja. Cada venta consume el stock ledger de PostgreSQL del Edge dentro de la misma transacción de la bandeja (`pos_commerce_inbox`): venta, líneas, pago, recibo con el folio de la caja, consumo del ledger. Si el ledger rechaza (`INSUFFICIENT_STOCK`) no se aplica nada.
- Autoridad de devolución `EDGE` sobre cada venta: cualquier caja de la misma sucursal puede devolverla. El conteo vivo del Edge decide (`REFUND_EXCEEDS_QUANTITY` si otra caja ya devolvió; `REFUND_STALE` si la venta cambió).
- Folios: cada caja tiene su serie `DEVICE` (la crea el administrador del Edge) y su arrendamiento (ADR-05 sin cambios). No se asigna folio al crear un carrito ni al reimprimir.
- Sin `sharedStock` (instancia central) el comportamiento no cambia: `test-pos-commercial-postgres` 27/27 (F02-E, F02-E2, F02-A, F02-B, F02-D).

## 2. Autoridad (permanente vs híbrido)

`EDGE_IMPLEMENTED` ahora incluye `folios.reserve`, `inventory.read/consume/return`, `sales.read/consolidate`, `cashSessions.read/consolidate`, `refunds.read/return/consolidate`. `inventory.reserve` (cupos de terminal) **sigue sin implementar a propósito**: bajo un Edge el ledger es la única autoridad de stock.

- PERMANENT: la matriz le da la autoridad (`authorityFor`).
- HYBRID: sin delegación verificada, o con una parcial, responde 409 `NOT_EDGE_AUTHORITY`. El lote comercial exige delegación de ventas, caja, devoluciones e inventario a la vez. Verificado con delegaciones **sintéticas** (C18); la emisión real desde la central es F03-C.

## 3. Lo que ofrece el Edge a las cajas y al administrador

| Ruta | Quién | Qué |
|---|---|---|
| `GET /offline-devices/sync/inventory` | caja | existencias de la sucursal (físico = vendible; reservado = 0 por política) |
| `GET /offline-devices/sync/sales/:id` | caja | venta por id o folio con conteo vivo de devoluciones (para devolver desde otra caja) |
| `GET /offline-devices/sync/history?scope=terminal\|outlet` | caja | propias; las de la sucursal solo si la caja puede devolver (`pos.return.create`), si no 403 |
| `POST /offline-devices/sync/folio-lease`, `/commerce`, `/commerce-recovery` | caja | existentes, ahora servidas por el Edge |
| `GET /edge/inventory`, `/edge/sales`, `/edge/sessions` | administrador | lectura de la sucursal; devoluciones por destino (dañada, defectuosa, inspección) |
| `POST /edge/terminals/:id/series` | administrador | serie de folios de la caja |

Política de reservas: los carritos no reservan; la venta se revalida contra el ledger al confirmar. Un carrito abandonado nunca retiene mercancía, y la disponibilidad en pantalla puede estar desactualizada (la transacción decide). No hay reservas por cobro pendiente en esta fase.

## 4. Eventos para F03-C (DISEÑADO + base implementada)

`pos_commerce_inbox` ya es el evento duradero transaccional con sus efectos: `opId`, `deviceId`, `terminalId`, `seq`, `payloadHash`, `dependsOn`, `state`, `centralRef` y acuse firmado por el Edge (C15). **No se añadieron columnas** (sin migración): el Edge de origen se deduce de la instalación y la generación de autoridad queda para F03-C, que debe añadirla en una migración aditiva. En una instalación permanente no existe estado "pendiente de sincronizar".

## 5. Evidencias: `verify-edge-commerce.mjs` 19/19 (PASS)

Proceso Edge real (HTTPS, CA propia) + PostgreSQL 18 desechable por loopback. Cajas sintéticas, no el runtime Windows.

C1 aprovisionamiento con serie y arrendamiento del Edge; C2 sin cupos; C3 existencias comunes; C4 dos sesiones de caja y ventas concurrentes; C5 folios distintos; **C6 última unidad: una venta confirmada, la otra `INSUFFICIENT_STOCK`, stock 0 y sin pedido/pago/recibo del perdedor**; C7 reintento tras respuesta perdida recupera el resultado original, mismo id con otro contenido rechazado; **C8 devolución en la caja 2 de una venta de la caja 1, con efectivo solo en el cajón de la caja 2**; **C9 dos cajas devuelven a la vez lo mismo: solo una**; C10 exceso rechazado; C11 mercancía dañada no regresa a existencias vendibles; C12 historial con permisos; C13 cortes independientes que cuadran con el Edge; C14 reinicio del Edge y repetición; C15 eventos duraderos; C16 aislamiento de sucursal y sesión; C17 revocación (410); C18 híbrido bloqueado; C19 5 cajas x 10 ventas + 40 secuenciales sin duplicados ni negativos.

## 6. Mediciones (loopback, un equipo, HTTPS, PostgreSQL en Docker)

| Medida | p50 | p95 |
|---|---|---|
| Confirmación de venta, secuencial (n=40) | 40 ms | 57 ms |
| Confirmación de venta, 5 clientes concurrentes (n=50) | 94 ms | 147 ms |
| Lectura de inventario | 5.9 ms | 7.2 ms |

Edge en reposo: 0 % CPU, 190 MB RSS. Objetivo preliminar p95 < 300 ms: cumplido **en loopback con clientes sintéticos**; no es una medición de LAN física ni del tiempo de interfaz. No se midieron 10 clientes ni almacenamiento/conexiones PostgreSQL.

## 7. Regresiones

`verify-edge-service` 13/13 (E8 actualizada: el Edge ya sirve folios y consolidación, no cupos); `local-identity` 40/40; `test-pos-commercial-postgres` 27/27; `edge-pki` 1/1. **No se reejecutaron** los laboratorios Windows (`pos-lab`, `till-lab`, `receipt-lab`, `refund-lab`, `commerce-lab`, `https-lab`, `edge-lab`) porque no se tocó Rust; `edge-lab` (F03-A) afirma bloqueos 409 que ahora cambiaron y debe actualizarse con el trabajo de runtime. No se ejecutaron lint/build web completos.

## 8. NO HECHO (bloquea el cierre de F03-B)

1. **Runtime Rust en modo Edge.** Hoy una caja vinculada a un Edge sigue su flujo de F02: consulta cupos (`stock-quotas`, que el Edge no sirve) y vende contra ellos. Falta: (a) vender artículos con inventario sin cupo local, consultando `/inventory`; (b) confirmar la venta solo al recibir el acuse `APPLIED` del Edge (empujar al cobrar, mostrar "pendiente de verificación" si se pierde la respuesta, reintentar con la misma identidad, `INSUFFICIENT_STOCK` como rechazo de cobro); (c) devolución de una venta de otra caja (consulta `/sales/:id`, sobre con `returnedBefore` del Edge); (d) historial de la sucursal; (e) indicador de estado del Edge sin "sin conexión" por falta de internet; (f) comportamiento al caer el Edge (bloquear, conservar borradores, reanudar).
2. Impresión de comprobantes confirmados por el Edge y comprobantes de devolución entre cajas: el formato existe (F02-D), no se probó el flujo bajo Edge.
3. Cambio de precio con carrito abierto: el Edge no reprecia ventas (usa el snapshot de la caja); la revisión del carrito es de la caja y no se reverificó.
4. Administración: solo lecturas y series; no se añadió UI a `edge-admin.html`, ni cambio de existencias, ni gestión de sesiones.
5. Seguridad: no se revisó la custodia de claves del Edge (sin DPAPI/TPM, sigue APTO CON CONDICIONES de F03-A); no se probó un impostor con huella distinta más allá de F03-A.
6. Mercancía "en inspección"/"dañada" como saldos propios: se registra el destino de la devolución, pero el ledger no tiene saldos separados.
7. Rendimiento con 10 clientes, red física, hardware, CPU/memoria de las cajas.
8. Condiciones heredadas de Windows (desinstalación 16/18, actualización interrumpida, Authenticode, DPAPI entre cuentas, piloto): sin cambios, siguen abiertas.

## 9. Dictámenes

| Ámbito | Dictamen |
|---|---|
| Autoridad comercial Edge (servidor) | APTO CON CONDICIONES (laboratorio) |
| Modo permanente de laboratorio | APTO CON CONDICIONES |
| Contratos de autoridad híbrida | APTO CON CONDICIONES (delegación sintética) |
| Inventario compartido, concurrencia, última unidad | APTO (servidor) |
| Reservas | APTO CON CONDICIONES (política: verificar al confirmar) |
| Ventas, cobros efectivo, folios, sesiones, cortes, movimientos | APTO (servidor) |
| Devoluciones entre cajas, prevención de duplicados | APTO (servidor) |
| Comprobantes e impresión bajo Edge | NO APTO (no probado) |
| Historial | APTO CON CONDICIONES (lectura; sin interfaz) |
| Administración | NO APTO (solo lecturas) |
| Seguridad / custodia | APTO CON CONDICIONES |
| Recuperación de resultados desconocidos | APTO (servidor); NO APTO (runtime) |
| Caída del Edge en las cajas | NO APTO (runtime) |
| Eventos comerciales F03-C | APTO CON CONDICIONES (sin generación/Edge de origen) |
| Rendimiento | APTO CON CONDICIONES (loopback) |
| Aislamiento empresarial | APTO |
| Compatibilidad POS autónomo y online | APTO CON CONDICIONES (suites de servidor verdes; laboratorios Windows sin reejecutar) |
| **Dos cajas Windows vendiendo y devolviendo** | **NO APTO** |
| Inicio de F03-C | NO APTO hasta cerrar el runtime en modo Edge |

## 10. Propuesta para continuar

F03-B2 (antes de F03-C): modo Edge en el runtime Rust (punto 1 de la sección 8), actualización de `edge-lab` para dos procesos Windows reales vendiendo la última unidad y devolviendo entre cajas, interfaz de administración y reverificación de impresión. Después F03-C: delegaciones reales del híbrido, Edge de origen y generación en los eventos, reenvío al central.

No se hizo push, despliegue ni cambios fuera de la base desechable.

## 11. Actualización F03-B3 (2026-12-08)

Lo pendiente de la sección 8 se cerró en F03-B3 (ver
`docs/RUNLY_EDGE_F03B3_COMMERCIAL_INTEGRATION_CLOSEOUT.md`). Hay dos cajas
Windows que venden y devuelven entre sí mediante el mismo Edge, y eventos con
Edge de origen y generación. `verify-edge-commerce` sube a 20/20.

Dictámenes actualizados:
- Dos cajas Windows vendiendo y devolviendo: APTO CON CONDICIONES (loopback).
- Cierre de F03-B: APTO CON CONDICIONES.
- Inicio de F03-C: APTO CON CONDICIONES, sujeto a autorización.
