# F03-D: operación permanente local, contingencia comercial, respaldo y recuperación (diseño)

Fecha: 2026-12-09. Autoriza: encargo F03-D (anexo 36 del plan maestro). Base: `4c864170f`.

## Objetivo

Tres recorridos verificables con servicios reales, PostgreSQL real y cajas Windows reales:

- **A. Operación permanente.** Edge inicializado sin instancia central que administra su establecimiento y opera dos cajas, con renovación local.
- **B. Contingencia.** Dos cajas con recursos autónomos concedidos de antemano siguen vendiendo con el Edge caído y consolidan después sin duplicar efectos.
- **C. Desastre.** Un Edge con historial se respalda, se restaura en otro servidor y recupera su autoridad sin reutilizar folios, existencias ni autorizaciones obsoletas.

Antes de esas tres, el checkpoint 0 cierra las condiciones de F03-C.

## Principios

- Nada nuevo duplica Commerce. El Edge reutiliza el importador F02-E/E2, el ledger, ADR-05 y los cupos F02.
- La autoridad se demuestra con firmas y generaciones, nunca con disponibilidad leída ni con un archivo copiado.
- Toda transición de autoridad es explícita y auditada. No hay conmutación transparente.
- Un respaldo restaurado nace bloqueado (`RECOVERY_REQUIRED`) hasta reconciliar su autoridad.

## Checkpoint 0

### Rotación real de generación (central → Edge híbrido)

- Nuevo servicio central `rotateGeneration`:
  - sube `edge_installation.generation`;
  - marca las delegaciones de generaciones anteriores como `RETIRED`, con instante de retiro;
  - emite una delegación nueva;
  - no toca existencias retenidas ni rangos de folios (cambiar la generación no libera recursos).
- Importador: un evento de generación anterior se consolida solo si su delegación está retirada y su hora comercial es anterior al retiro (operación histórica legítima). Lo posterior al retiro va a conciliación (`GENERATION_FENCED`).
- Edge: acepta la nueva delegación y sube `minGeneration` persistido. Una delegación de generación anterior queda rechazada (`FENCED`), incluso tras reiniciar.

### Retirada efectiva de claves

- El Edge ancla en la vinculación la clave de la autoridad de recuperación central y la versión de confianza.
- Cada confianza ofrecida por la central se acepta solo si cumple todo esto:
  - misma instancia y misma clave de recuperación;
  - versión no menor;
  - cada actualización nueva firmada por la recuperación anclada, en orden;
  - retiradas monótonas: una clave retirada nunca vuelve;
  - claves nuevas solo por endoso de una clave vigente o por actualización de recuperación.
- La función pura `advanceEdgeTrust` vive en `edge-trust.js` y tiene pruebas unitarias.
- Las claves retiradas quedan solo para verificar registros históricos. Una delegación, un acuse o un paquete nuevos firmados por una clave retirada se rechazan.
- Edge permanente: `edge.mjs recover-key` usa la custodia raíz (fuera del directorio de datos) para:
  - generar una clave operativa nueva;
  - volver a firmar la identidad con la generación siguiente;
  - publicar la actualización `RETIRE` firmada por la raíz.
- Las cajas la aplican en su siguiente renovación (`identity::apply_trust_update`, F03-A).

### Vencimiento real

- La central del laboratorio emite delegaciones de pocos segundos (`delegationTtlMs`) y el tiempo pasa de verdad; no se toca el reloj del sistema.
- El Edge guarda un piso de reloj monótono: el máximo entre la hora local vista y la `serverTime` central. La validez se calcula sobre ese piso, así que atrasar el reloj no revive una delegación vencida (prueba unitaria con reloj inyectado).
- Límite documentado: restaurar el disco completo restaura también el piso. Eso lo cubre el checkpoint 3.

### Panel central y rendimiento

- `verify-edge-central-panel.mjs`: stack Supabase desechable (GoTrue real), API del árbol de trabajo, web y Chromium. Dos usuarios con roles distintos (administrador y solo lectura) y un Edge híbrido real vinculado. Acciones: registrar, aprobar por huella, delegar existencias y folios, renovar, revocar, conciliar, rotar generación.
- Rendimiento: ventas centrales en línea (servicio comercial real) sin sincronización, con un Edge consolidando y con dos Edge consolidando a la vez. Se reportan p50, p95, errores, duración, CPU y conexiones.

## Checkpoint 1: Edge permanente desde cero

- `edge.mjs bootstrap` sobre una base vacía crea, en una transacción, la empresa, la sucursal, el perfil del administrador inicial, los roles POS (cajero, supervisor, administrador) con permisos del catálogo, los ajustes POS, las formas de pago y el perfil de comprobante. Después llama a `initEdge` en modo `PERMANENT`. No hay contraseñas por defecto: la del administrador se pide en la línea de comandos.
- Administración local (página del Edge, rutas con sesión): operadores y supervisores (perfil, membresía, rol), terminales, productos con precio e impuesto, existencias por ajuste del ledger (`stock.move`, fuente `EDGE_ADJUSTMENT`), series y aprovisionamiento (existentes).
- Sesiones: siguen en memoria. Reiniciar exige volver a entrar.
- Recuperación de acceso: `edge.mjs admin-reset --custody <archivo>` exige la custodia raíz fuera del directorio de datos, reemplaza la contraseña de un administrador y lo audita. No hay credenciales universales.
- Las operaciones de un Edge permanente nunca aparecen pendientes de una instancia superior (`upstream: none`).

## Checkpoint 2: contingencia autónoma

Reutiliza el motor autónomo F02 de la caja: cupos, arrendamientos, venta `CONFIRMED_LOCAL` y outbox.

- **Concesión de contingencia.** La emite el Edge con su clave operativa. Contiene identidad, Edge emisor, empresa, sucursal, terminal, generación, vigencia, cupos, serie y rango exclusivos, operadores y capacidades. En un Edge híbrido sale solo de lo que el Edge posee (su ledger contiene únicamente existencias delegadas), así que no puede subdelegar de más.
- **Existencias.** Los cupos de contingencia se reservan en el Edge con `committedQuota` antes de la caída. Las ventas conectadas ya no pueden consumirlos. Nada se libera por vencimiento: solo con la consolidación o con una liberación firmada.
- **Folios.** Serie `DEVICE` de contingencia por caja, distinta de la serie normal, con arrendamiento ADR-05. Sin superposición y sin renumerar.
- **Estados en la caja:** `EDGE_CONNECTED`, `EDGE_UNREACHABLE`, `CONTINGENCY_READY`, `CONTINGENCY_ACTIVE`, `RECONCILING`, `EDGE_RESTORED`, `BLOCKED`.
- **Activación.** Explícita, por un supervisor con PIN y auditada. Solo se permite con concesión vigente y sin operaciones de resultado desconocido que afecten dinero o la sesión. Esas operaciones quedan pendientes de verificación: nunca se repiten en el motor autónomo.
- **Sesión de caja.** Se abre una sesión de contingencia ligada a la sesión del Edge (`parentSessionId`), con su propio fondo declarado. La sesión del Edge no se cierra sola.
- **Devoluciones.** Solo de ventas de contingencia de la misma caja (autoridad exclusiva). Las devoluciones entre cajas quedan bloqueadas.
- **Regreso.** Se verifica la huella y la generación, se resuelven los pendientes, se envían las operaciones autónomas por el canal de consolidación del Edge (el importador consume el cupo en vez del ledger compartido), se concilia y se vuelve a `EDGE_CONNECTED`. En híbrido el evento conserva su origen hasta la central.

## Checkpoint 3: respaldo y recuperación

- **Respaldo lógico.** `pg_dump` en formato custom, desde el contenedor del laboratorio o el binario del sistema. No hay motor propio.
- **Cifrado.** AES-256-GCM con una clave aleatoria por respaldo, envuelta para la autoridad de recuperación. La envoltura usa X25519 sellado, con una clave de recuperación de respaldos separada de la raíz de identidad. Las claves operativas nunca entran al respaldo de datos.
- **Manifiesto firmado** por la clave operativa: Edge, empresa, sucursal, versión de esquema, protocolo, generación, componentes, hashes y fecha.
- **Restauración.** Verifica el manifiesto, la integridad y el establecimiento, y rechaza respaldos manipulados, incompletos o de otra empresa. Restaura en una base nueva y deja `edge_recovery_state = RECOVERY_REQUIRED`: sin autoridad comercial hasta reconciliar.
- **Reconciliación de autoridad.**
  - Generación nueva.
  - Series viejas revocadas.
  - Series nuevas a partir del máximo folio visto en cualquier evidencia (central, eventos, cajas).
  - Cupos y existencias potencialmente consumidos en cuarentena.
  - Las cajas reenvían lo que tienen (outbox).
- **Reemplazo de servidor.**
  - Identidad nueva con la custodia raíz (permanente) o con registro nuevo y revocación del anterior en la central (híbrido).
  - Las cajas aceptan la nueva CA solo por migración de confianza firmada por la raíz anterior o con la huella confirmada por un supervisor; nunca por la dirección IP.
- **Doble autoridad.** El servidor antiguo que reaparece:
  - queda con su generación retirada;
  - la central lo rechaza;
  - las cajas migradas no vuelven a él.
- **Política de respaldos.** Configuración de frecuencia, retención, destinos autorizados (lista cerrada de directorios), verificación y avisos.

## Fuera de alcance

Instalador definitivo, servicio del sistema, PostgreSQL nativo, red física, Device Hub, custodia real, F03-E.
