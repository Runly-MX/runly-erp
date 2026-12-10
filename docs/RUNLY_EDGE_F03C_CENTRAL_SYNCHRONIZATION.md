# Runly Edge F03-C: sincronización Edge–ERP y autoridad comercial distribuida

Fecha: 2026-12-09. Rama `main`, sin push, sin despliegue, sin publicación.
SHA inicial `6784326d8`. SHA final: ver sección 17.

Este documento cierra F03-C. Todo lo descrito corre en una sola máquina por
loopback, con PostgreSQL desechables, claves sintéticas y datos sintéticos. No
certifica una red física ni producción.

Niveles de evidencia usados:

- **Servidor**: rutas y servicios reales sobre PostgreSQL desechable.
- **Navegador**: Chromium real contra la página de administración del Edge.
- **Runtime**: binario Windows release-lab real conducido por CDP.
- **Integración**: procesos reales (instancia central, Edge, cajas) hablando por HTTPS.
- **Hardware físico**: ninguno.

## 1. Resumen

Una instancia central real delega autoridad comercial a un Edge híbrido. El Edge
opera dos cajas Windows reales sin la instancia central (ventas, última unidad,
rechazo por encima de lo delegado). Después consolida en la central conservando
dinero, inventario, folios, devoluciones e identidades. Esto incluye una
respuesta perdida tras el commit central y un reinicio del Edge con eventos
pendientes.

Con dos establecimientos (Edge A y Edge B, bases independientes) el inventario
se conserva entre autoridades y no se repite ningún folio. Las falsificaciones
de alcance, delegación, generación, clave y contenido se rechazan.

## 2. Commits propios

| Commit | Contenido |
|---|---|
| `0f268a746` | Checkpoint 0: devolución con Edge detenido y revocación durante una devolución pendiente (binario release-lab) |
| `46a377192` | Checkpoints 1–3 (motor): registro, vinculación, aprobación, delegaciones, existencias y folios delegados, importación central, sincronización ascendente y descendente, laboratorio `verify-edge-central` |
| `ee7284690` | Edge híbrido con dos cajas Windows release-lab (`edge-hybrid-pos-lab`) |
| `cbbeb50e3` | Administración central (Identidad > Dispositivos) y centro de sincronización del Edge |
| `c5f0d2e75` | Dos establecimientos (`verify-edge-multi`), guardia de devolución en vista previa central |
| `cd0f4fd29` | La suite PostgreSQL POS aplica la migración F03-C tal cual |
| `2cea56645` | Banco de medición de sincronización |

## 3. Checkpoint 0: escenarios pendientes de F03-B3

`edge-pos-lab.mjs` con el binario release-lab SHA-256
`01209fa8bca2a4762306a434200a56e94b1ffd46cf36150d5643f07ed02ec100` (el mismo
del cierre F03-B3; ninguna fuente nativa cambió en F03-C).

Resultados:

- **C0-1a.** Edge detenido tras la cotización. La confirmación no sella intención ni paga. Tras reiniciar, el mismo intento confirma una vez.
- **C0-1b.** Una devolución sellada cuyo envío nunca llegó queda sin verificar y sin efectivo. Tras el reinicio confirma una vez; una recuperación repetida no cambia nada.
- **C0-2.** Revocación durante una devolución pendiente:
  - Las operaciones nuevas quedan bloqueadas.
  - La evidencia del Edge se conserva.
  - El resultado se recupera solo por la recuperación autorizada, sin segunda devolución ni segundo pago.
- **C0-3.** Las existencias se restauran exactamente una vez.

## 4. Identidad híbrida y vinculación

Comandos:

- `edge.mjs init --mode hybrid` crea una identidad firmada por la raíz del Edge con modo `HYBRID`. La base puede estar vacía: empresa, sucursal y catálogo llegan de la central. El modo está firmado y no cambia después.
- Un Edge permanente sigue sin requerir vinculación (los laboratorios permanentes pasan sin cambios).

Flujo de vinculación:

1. El administrador central registra el Edge de una sucursal. Solo puede haber uno no revocado por sucursal (bloqueo consultivo).
2. Recibe un código de un solo uso `instalación.instancia.secreto`, que vence en 24 h y se guarda como hash.
3. `edge.mjs link --url --ca --code` presenta:
   - la identidad firmada,
   - la clave pública raíz,
   - la clave operativa,
   - una prueba de posesión ligada a ese registro (`runly.edge-enroll/v1`).
4. TLS se verifica contra la CA central fijada o contra el almacén del sistema. No se relaja nada.
5. El Edge queda `AWAITING_APPROVAL`.
6. El administrador aprueba solo escribiendo la huella que muestra el Edge.

Cada solicitud Edge → central va firmada con la clave operativa
(`runly.edge-sync/v1|instancia|edge|timestamp|ruta+query|hash del cuerpo`).
La ventana de repetición es de 5 minutos. Las escrituras son idempotentes.
La central nunca llama al Edge.

Evidencia (`verify-edge-central`):

- **P1.** Un Edge por sucursal; código erróneo o reutilizado rechazado.
- **P2.** Sin delegación antes de la aprobación; huella errónea rechazada.
- **P11.** Solicitud sin firma o vencida rechazada (401).

Evidencia (`verify-edge-multi`):

- **M18.** Una solicitud firmada con la clave de otro Edge da 401.

## 5. Delegaciones reales

La central firma `runly.edge-delegation/v1` con su anillo de claves (las mismas
de las concesiones) para:

- el Edge y su clave operativa,
- su empresa y sucursal,
- su generación,
- la ventana `notBefore`/`notAfter` (24 h por defecto, `EDGE_DELEGATION_TTL_MS`),
- los recursos: identidad, catálogo y precios de lectura, folios, inventario consumir/devolver, ventas, sesiones y devoluciones consolidar.

Configurar catálogo o precios queda en la central.

La delegación se renueva en cada contacto cuando le queda menos de la mitad de
su vida. El Edge la acepta solo si cumple todo esto:

- verifica contra la confianza central fijada,
- nombra su clave y su alcance,
- no es más antigua que la última aceptada (anti-rollback por `iat` y generación mínima).

Un Edge desconectado opera hasta `notAfter` (autonomía acotada). Sin delegación
vigente responde 409 y las cajas conservan sus datos. Cada evento comercial
lleva `delegationRef` = SHA-256 del token. La central solo acepta referencias a
delegaciones que ella emitió para ese Edge.

## 6. Inventario delegado

- `assignStock` toma unidades de las existencias **libres** de la sucursal: el saldo menos los cupos de terminales y menos lo retenido por Edge. Usa el mismo bloqueo que el ledger, los cupos y las ventas en línea, y es idempotente por solicitud.
- `committedQuota` (el único punto de control de las salidas en línea) ahora suma lo retenido por cada Edge. Así, la central, dos Edge o una terminal autónoma no pueden comprometer la misma unidad.
- En el Edge las unidades entran a su ledger una sola vez (`edge_applied_stock`, clave de operación por asignación).
- La importación central de una venta del Edge consume la delegación (`consumed`, evento `CONSUMED`) y mueve el ledger central en la misma transacción que la idempotencia.
- Una devolución revendible aumenta `returned`. Una dañada no se reincorpora.
- Liberación: la central solo *pide* unidades de vuelta. El Edge las retira de su ledger y lo informa firmado. La central libera con acuse firmado.

Evidencia:

- **P3.** Delegación de 10, repetición idempotente, exceso sobre lo libre rechazado.
- **P6.** Venta por encima de lo delegado rechazada.
- **P9.** Retenido 6 tras ventas en dos cajas y una devolución.
- **P10.** Liberación de 2, una vez en cada lado.
- **H4** (Windows): 29 unidades rechazadas con 28 delegadas aunque la sucursal central tiene 50.
- **M15**: ejemplo 100/40/30 por sucursal.
  - A vende 12 y recibe 1 de vuelta: retenido 29, saldo 89, libre 60 (igual que antes).
  - B vende 8, la devolución dañada no se revende: retenido 22, saldo 92, libre 70.
  - La central no puede entregar 61 a A.

Corrección colateral: el ledger ya no atribuye a "cupo de una terminal" una salida que simplemente excede el saldo.

## 7. Folios

La central delega a un Edge rangos de la serie DEVICE de cada caja mediante
`grantLease` sin dispositivo (ADR-05; idempotente por solicitud;
`edge_folio_delegation`).

El paquete descendente copia cada serie al Edge, acotada a la ventana
arrendable: el bloque delegado que contiene el siguiente número, o el
primero posterior. Nunca se arrienda dentro de un hueco (prueba unitaria
`edge-bundle-apply.test.js`). Un Edge híbrido no crea ni revoca series locales
(`CENTRAL_AUTHORITY`, P4). La central acepta el folio de una venta de Edge solo
dentro de un rango delegado a ese Edge. No se renumera nada.

Evidencia:

- **P5, H3.** Arrendamientos y folios dentro del rango delegado.
- **M16.** Ningún folio repetido entre dos establecimientos.

## 8. Autoridad de devolución

Una venta importada desde un Edge queda con `refundAuthority = EDGE` y
`refundAuthorityRef = edge:<id>`.

La central la rechaza en línea con `REFUND_AUTHORITY_EDGE`, tanto en la
devolución como en su vista previa (M20). La migración amplía el CHECK de
autoridad, que antes no admitía `EDGE`; este defecto latente quedó corregido.
La importación de una devolución de Edge exige que la venta pertenezca al
mismo Edge y sucursal. Otro Edge ni siquiera encuentra la venta (M20).

## 9. Eventos, sincronización ascendente, acuses y dependencias

El Edge reutiliza `pos_commerce_event` (F03-B3): proyección firmada con cursor,
origen `DELEGATED_EDGE`, generación y `delegationRef`.

Ciclo saliente:

- Lotes de hasta 100 en orden de cursor.
- El cursor avanza solo sobre eventos con un acuse **firmado y verificado** (`runly.edge-sync-ack/v1`). El acuse vincula:
  - instancia y Edge,
  - evento y operación,
  - hash de integridad,
  - generación,
  - estado,
  - referencia central.
- Recepción no es aplicación. Los estados no finales (`WAITING_DEPENDENCY`) se consultan hasta asentarse.
- Un HTTP 200 sin acuse válido no consolida nada (M19c: acuse manipulado, el evento sigue pendiente).

Lado central (`edge_sync_receipt`):

- Verifica firma, hash, alcance, terminal, delegación, generación y ventana comercial.
- Aplica con **el mismo importador** de Commerce (inbox, identidad comercial, una transacción por operación).
- Guarda el sobre para reanudar dependencias.
- Un evento final devuelve su acuse original.
- El mismo id con otro contenido es incidencia `EVENT_CONFLICT`, y el primero se conserva (M19b).

Sin ciclos: el paquete descendente lleva configuración y catálogo, nunca
operaciones, y el Edge no genera eventos al aplicarlo.

Evidencia:

- **P7, H7.** Respuesta perdida tras el commit central: mismo acuse, una sola orden.
- **P8.** Reenvío completo desde el cursor 0 sin efectos.
- **P9.** Devolución entre cajas que depende de su venta.
- **H7.** Reinicio del Edge con pendientes.
- **M5.** Dos Edge sincronizando a la vez.
- **M10–M14.** Reconexión escalonada.

Reintentos: backoff exponencial con jitter (máximo 5 min), un ciclo en vuelo a la vez, ciclo manual desde el centro de sincronización.

## 10. Sincronización descendente

El paquete `runly.edge-bundle/v1` contiene:

- empresa y sucursal con sus cajas,
- ajustes, formas de pago y perfil de comprobante,
- roles y permisos de operadores POS,
- identidad mínima de usuarios, sin dirección, teléfono ni avatar,
- catálogo y disponibilidad por sucursal,
- series delegadas.

Se versiona por hash canónico, va firmado y el Edge lo aplica **en una sola
transacción**. Lo que desaparece se desactiva, no se borra. Las existencias
locales nunca se sobrescriben.

Evidencia:

- **P2.** Catálogo inicial.
- **P10, M14.** Cambio de precio central.
- **M19c.** Paquete manipulado rechazado (`BUNDLE_HASH`), versión anterior intacta.

Atajo documentado en código: el paquete se reconstruye completo cuando cambia. Para catálogos muy grandes conviene paginar por `updatedAt`.

## 11. Revocación y recuperación

La central distingue tres tipos de revocación: administrativa, equipo extraviado
y clave comprometida (solo escala). La revocación:

- detiene las renovaciones y la sincronización ordinaria,
- revoca las delegaciones de folios,
- conserva las existencias retenidas hasta conciliar.

El Edge lo sabe en su siguiente contacto y deja de aceptar operaciones nuevas.
Lo que vendió antes llega solo dentro de una ventana de recuperación de 72 h que
abre el administrador (canal `RECOVERY` del importador, mismas reglas de
F02-E: lo posterior a la revocación va a conciliación).

Evidencia: P12.

## 12. Administración

**Central** (Identidad > Dispositivos, panel "Edge de establecimiento"), con componentes de `@runly/ui` y permisos `identity.devices.*`. Permite:

- registrar un Edge y mostrar el código una vez;
- aprobar por huella;
- revocar por tipo;
- autorizar recuperación;
- delegar existencias y rangos de folios.

Muestra estado, versión, "última información recibida", delegación, existencias asignadas, rangos, terminales y operaciones. Incluye un panel de conciliación con fecha comercial y fecha de recepción separadas, y acciones reintentar, aceptar motivo revisable o rechazar con nota. No hay botón de forzar aplicación.

**Edge** (centro de sincronización en `/edge/admin`). Muestra:

- instancia superior y estado de vinculación,
- modo y comunicación,
- última sincronización y próximo intento,
- versión de catálogo,
- delegación vigente,
- folios disponibles y existencias delegadas,
- operaciones pendientes y consolidadas,
- dependencias, incidencias y devoluciones de existencias pendientes.

Acciones:

- sincronizar, reintentar o entregar en recuperación, según el estado;
- consultar resultados;
- exportar un diagnóstico saneado, sin tokens, claves, cargas ni URL.

Un Edge permanente indica que no tiene instancia superior. Un Edge híbrido oculta el cambio local de precio.

Evidencia visual:

- Capturas claro/oscuro en `.artifacts/f03c-multi-36668/` (M22, navegador).
- El panel central compila (`build:web`) pero no se capturó en un navegador con sesión: requiere una instancia con la migración aplicada y no se toca la base compartida.

## 13. Reportes existentes

Verificado a nivel de datos (servidor), no en las pantallas de reportes (M21, M16–M17):

- La venta importada conserva su hora comercial original (`paidAt` = hora local del Edge, anterior a `importedAt` y a la recepción).
- Conserva su sucursal y terminal de origen.
- Tiene su sesión de caja por caja.
- Pagos y devoluciones de cada sucursal suman igual en el Edge y en la central.

El agrupamiento por Edge de origen se obtiene por `refundAuthorityRef` y por `edge_sync_receipt`; no hay columna nueva en `pos_order`.

## 14. Migraciones

`20270212000000_edge_central_sync` es aditiva:

- Nueve tablas con RLS y sin acceso para `anon`, `authenticated` ni `PUBLIC`.
- CHECKs de cantidades no negativas y retenido ≥ 0, rango de folios, ventana de delegación y estados.
- Se amplía `pos_order_refund_authority_chk` a `EDGE`.

No se editó ninguna migración aplicada. La extracción sigue por `git cat-file`.

Resultados:

- **M1–M9** (`scripts/verify-pos-migrations-upgrade.mjs`): PASS con las 332 migraciones.
  - Instalación limpia.
  - Cadena anterior.
  - Instancia previa con datos.
  - Actualización interrumpida.
  - Recuperación.
  - Datos intactos.
  - Esquema POS completo.
  - Catálogo igual a una instalación limpia.
  - Deriva Prisma igual a la limpia.
- Suite PostgreSQL POS comercial: aplica la migración tal cual sobre datos existentes, 28/28.
- La base del Edge se crea desde el esquema actual (laboratorios). La instalación nativa del Edge es F03-E.

## 15. Laboratorios

| Laboratorio | Nivel | Resultado |
|---|---|---|
| `verify-edge-central` (P1–P12) | Integración, cajas sintéticas | PASS |
| `edge-hybrid-pos-lab` (H1–H8) | Runtime: dos binarios Windows release-lab bajo Edge híbrido | PASS |
| `verify-edge-multi` (M1–M22) | Integración + navegador; Edge B con cliente sintético | PASS |
| `edge-pos-lab` (C0 y F03-B3) | Runtime, Edge permanente | ver sección 16 |

Multicaja: Edge A con dos binarios Windows (`edge-hybrid-pos-lab`). Edge B
demuestra autoridad propia y operaciones reales con el cliente integrado
sintético que construye los mismos sobres que el runtime Rust. No se exigieron
cuatro compilaciones.

Escenarios del checkpoint 3 (sección 30 del encargo):

| # | Escenario | Evidencia |
|---|---|---|
| 1–4 | Vinculación, inventario, folios, catálogo | M1–M4 |
| 5 | Ventas independientes | M5 |
| 6–9 | Desconexión de ambos, continuidad, cambio de catálogo, operaciones locales | M6–M9 |
| 10–14 | Reconexión de A y luego B, consolidación, catálogo | M10–M14 |
| 15 | Conservación de inventario | M15 |
| 16–17 | Folios, efectivo | M16–M17 |
| 18–19 | Aislamiento, delegación manipulada | M18–M19c |
| 20 | Devolución incompatible entre autoridades | M20 |

## 16. Regresiones y mediciones

### 16.1 Laboratorios nativos Windows (runtime)

| Laboratorio | Resultado | Nota |
|---|---|---|
| `edge-pos-lab` | 50 escenarios OK; 1 FAIL (B3-19) | Todos los escenarios funcionales y C0 pasan. Falla solo el censo final: `msedgewebview2.exe` mantiene TLS con una dirección IPv6 de Microsoft en 443 |
| `edge-lab` | 25 OK; 1 FAIL (S8) | S8 es el mismo censo de WebView2 que B3-19. S9 confirma que la comunicación local continúa con la central caída |
| `commerce-lab` | 23/23 | |
| `refund-lab` | 21/21 | |
| `https-lab` | 21/21 | |
| `pos-lab` | 57/57 | |
| `till-lab` | 31/31 | Primera corrida: error del laboratorio `SCHEMA_TOO_NEW` tras P1 (ver abajo) |
| `receipt-lab` | 21/21 | |

**Hallazgo de entorno en `till-lab`.** El laboratorio copia la base del binario
release-lab (esquema SQLite 10 de F03-B3) al binario de depuración
`target-pos/debug`. Ese binario se compiló el 2026-12-07, antes de la migración
10, y rechazó la base con `SCHEMA_TOO_NEW`. El producto se comportó bien: el
binario se negó a abrir una base más nueva. Con el binario de depuración
recompilado (`CARGO_TARGET_DIR=target-pos cargo build`) el laboratorio pasa
31/31. `commerce`, `refund`, `pos` y `receipt` se repitieron con el binario
nuevo, todos en verde.

Ninguna fuente nativa cambió en F03-C. B3-19 y S8 no cuentan como aprobados.

### 16.2 Pruebas de servidor y unitarias

- `verify-edge-service`, `verify-edge-events` (8), `verify-edge-commerce`: PASS.
- API POS, Edge y catálogo (`node --test`): 105/105.
- SDK: 105/105.
- Identidad local: 40/40.
- Offline: 139/139.
- PostgreSQL POS comercial: 28/28.
- Rust integración: 85 pasan y 5 ignoradas en 13 objetivos. Las ignoradas se cuentan como no ejecutadas. Rust unitarias de la biblioteca: 2/2.
- `pnpm lint` limpio. `build:web` correcto.

### 16.3 Rendimiento

Edge híbrido sobre PostgreSQL desechable, por loopback, 300 artículos
(`verify-edge-sync-bench.mjs`). Las ventas se acumulan con la central caída y
luego se consolidan en una sola sincronización.

| Medida | 100 ventas | 1000 ventas |
|---|---|---|
| Confirmación local p50 / p95 | 76 / 86 ms | 72 / 134 ms |
| Confirmación local durante la sincronización, p50 / p95 | 91 / 121 ms | 104 / 137 ms |
| Crecimiento de la base del Edge | 1,36 MB (13,9 KB por venta) | 10,8 MB (11,1 KB por venta) |
| Edge en reposo | 0 % CPU, 206 MB RSS | 0 % CPU, 218 MB RSS |
| Sincronización completa | 9,0 s | 94,1 s |
| Eventos por segundo | 11 | 11 |
| Aplicación central por evento | 90 ms | 94 ms |
| Entregados / esperados | 120 / 120 | 1020 / 1020 |

Otros datos:

- Descarga inicial del catálogo: 1,1 s.
- Conservación de la delegación: 1140 vendidas = 1140 consumidas en la central.
- Referencias de fases previas: 129 ms y 195 ms p95.
- Windows híbrido (H8): p95 94 ms.
- El objetivo de 300 ms p95 se cumple en todos los casos.

En la corrida de 1000, la caja sintética chocó dos veces con el límite del Edge
(600 solicitudes por minuto por dirección). Esperó la ventana y reenvió la misma
operación, que es idempotente; esos intentos no se cronometran. El límite no se
relajó.

**Riesgo.** La aplicación central es secuencial: una transacción del
importador por operación, unos 11 eventos por segundo. Un establecimiento que
vuelve tras un día de 1000 ventas tarda alrededor de un minuto y medio en
consolidar. Mientras tanto sigue vendiendo sin degradación. No se midió el
efecto sobre las ventas en línea de la central durante la consolidación.

## 17. Cierre

### 17.1 B3-19 (investigación acotada)

Se repite igual que en F03-B3. El proceso navegador de WebView2
(`msedgewebview2.exe`, hijo del runtime) mantiene conexiones TLS en 443 con
direcciones IPv6 de Microsoft. Al mismo tiempo:

- la página no hace ninguna solicitud fuera del loopback,
- el proxy de denegación propio (B3-18) bloquea toda sonda nativa,
- la operación comercial no depende de esa conexión (S9 y C0 pasan).

Atribuirla con certeza (actualización de componentes de Edge, SmartScreen o
telemetría) requiere una captura de paquetes o una política de grupo de
WebView2 en la máquina. Ambas quedan fuera del alcance (no se modifica el
firewall ni se instala nada global). Queda **abierto**, sin cambios de código.

### 17.2 No hecho y límites

- **Generación y clave.** La rotación de generación (fencing) y la clave retirada se probaron solo con eventos falsificados (`GENERATION_MISMATCH`, 401), no con una rotación real de un Edge en uso.
- **Vencimiento de la delegación.** Se probó de forma indirecta (el Edge rechaza sin delegación vigente); no se esperó un `notAfter` real con cajas Windows.
- **Panel central.** No se probó en navegador con sesión; solo compila.
- **Edge B.** Usa el cliente sintético, no binarios Windows.
- **Red.** Todo por loopback en una máquina; sin red física, sin una segunda máquina y sin pérdida de paquetes real.
- **Rendimiento.** No se midió el efecto sobre las ventas en línea de la central durante una consolidación.
- **Paquete descendente.** Se reconstruye completo en cada cambio (atajo documentado).
- **Fuera de alcance:** instalación nativa del Edge, conmutación automática, Device Hub, F03-D.

### 17.3 Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Escenarios pendientes de F03-B3 | APTO | C0-1a, C0-1b, C0-2, C0-3 en runtime release-lab |
| Identidad híbrida | APTO | P1, M1, H1; modo firmado e inmutable |
| Vinculación | APTO CON CONDICIONES | Solo con CA de laboratorio y loopback |
| Delegaciones reales | APTO CON CONDICIONES | Vencimiento y rotación de generación sin prueba directa |
| Inventario delegado | APTO | P3, P6, P9, P10, H4, M15, conservación en el banco |
| Folios | APTO | P5, H3, M16, prueba unitaria de la ventana |
| Autoridad de devolución | APTO | M20, P9; CHECK corregido |
| Eventos comerciales | APTO | Reutiliza `pos_commerce_event` e importador |
| Sincronización ascendente | APTO | P7, P8, H7, M5, M10–M14, 1020/1020 en el banco |
| Sincronización descendente | APTO CON CONDICIONES | Paquete completo por cambio; paginación pendiente |
| Idempotencia | APTO | P7, P8, H7, M19b |
| Acuses | APTO | Firmados y verificados; M19c |
| Dependencias | APTO | P9 (`WAITING_DEPENDENCY` resuelto) |
| Conciliación | APTO CON CONDICIONES | Servidor sí; panel central sin prueba de navegador |
| Recuperación | APTO | P12, C0-2, H7 |
| Revocación | APTO | P12, C0-2, P16 |
| Seguridad | APTO CON CONDICIONES | M18, M19, P11; B3-19 abierto; sin red física |
| Administración central | APTO CON CONDICIONES | Solo build; sin navegador con sesión |
| Administración Edge | APTO | M22 claro/oscuro en navegador |
| Reportes existentes | APTO CON CONDICIONES | Verificado en datos, no en pantallas |
| Compatibilidad de modos | APTO | Laboratorios permanentes y autónomos sin cambios |
| Migraciones | APTO | M1–M9, PostgreSQL POS 28/28 |
| Rendimiento | APTO CON CONDICIONES | p95 ≤ 137 ms; aplicación central secuencial de 11 eventos/s |
| Laboratorio multicaja | APTO CON CONDICIONES | Dos binarios Windows; B3-19 y S8 abiertos |
| Laboratorio multiestablecimiento | APTO CON CONDICIONES | Edge B sintético; loopback |
| Inicio de F03-D | APTO CON CONDICIONES | Solo con autorización explícita |
| Producción | **NO APTO** | Sin red física, sin instalación nativa del Edge, B3-19 abierto, sin QA en hardware |

### 17.4 Propuesta F03-D

1. **Laboratorio en red física.**
   - Dos máquinas y un Edge en una tercera.
   - Cortes reales de enlace, latencia y pérdida de paquetes.
   - Repetir H1–H8 y M1–M22 fuera de loopback.
2. **Rotación real.**
   - Generación del Edge en uso y retiro de clave central con ventas pendientes.
   - Vencimiento real de `notAfter` con cajas Windows.
3. **Panel central en navegador.**
   - Instancia desechable con la migración.
   - Registrar, aprobar, delegar, conciliar y revocar desde la UI real, con capturas claro/oscuro.
4. **Aplicación central por lotes.** Agrupar operaciones independientes por transacción, conservando la idempotencia por operación, y medir el impacto en ventas en línea durante la consolidación.
5. **Paquete descendente incremental.** Paginado por `updatedAt` para catálogos grandes.
6. **Edge B con binarios Windows**, si hay hardware.
7. **B3-19**, con captura de paquetes autorizada o política de grupo de WebView2 en una máquina de laboratorio.

### 17.5 SHA final

`2cea56645` (banco de medición) más el commit de este documento y del anexo. Sin push, sin despliegue, sin publicación.
