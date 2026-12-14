# MI02-D1 + MI02-D2 — Operaciones masivas, campos personalizados y acciones

Veredicto: PARCIAL. Base: `2eb8f078a`. Local, sin push. Los flags `MIRAI_UNIVERSAL_READS` y `MIRAI_UNIVERSAL_WRITES` siguen apagados por defecto.

## Que funciona (PostgreSQL real desechable, servicios reales, proveedor de IA simulado)
Evidencia: `evidence/mi02d-real.json`, script `scripts/mirai-mi02a1/d-real.mjs`.

- Accion `inventory.items.bulk_update` (Inventarios): estado, ubicacion o un valor de campo personalizado sobre un ResultSet. Maximo 200 equipos. Sin eliminacion ni edicion arbitraria de columnas.
- Reutiliza el ResultSet de MI01-C (`select` + `validateSelection`): la seleccion queda congelada y ligada a la propuesta con su `selectionHash`. Equipos nuevos posteriores no entran. Un ResultSet parcial, expirado o de otra empresa se rechaza.
- Reutiliza el servicio de propuestas de MirAI (sin sistema nuevo): propuesta persistente, tarjeta, confirmacion solo por HTTP del usuario, claim atomico, auditoria por equipo via `inventoryService.updateItem`.
- La revision muestra: cambio, seleccionados, se modificaran, ya cumplen, con otro valor (se conservan), sin permiso de area, excluidos. El boton "Revisar equipos" abre el `ResultSetCard` existente.

## "Necesidades Aeropuerto"
No existe un tipo Grupo. Es un campo personalizado `select` (o `text`) de Inventarios (`InvCustomField`/`InvCustomFieldValue`, un valor de texto por equipo y campo, sin multiseleccion ni entidad de grupo). Se resuelve asignando una opcion existente de ese campo. Por defecto `onExisting='skip'`: los equipos con otro valor lo conservan (en la prueba, "Operacion" se conservo) y solo se reemplaza con `replace` explicito. Si el campo o la opcion no existen se informa y NO se crean (conteo de campos sin cambio). Solo tipos text/select.

## Atomicidad y conflictos
- Antes de escribir se valida todo (hash/vigencia de la seleccion, pertenencia de ids, version `updatedAt` por equipo, permiso de area): cualquier discrepancia aborta con cero cambios (probado: un cambio concurrente en 1 de 200 -> 0 modificados).
- La escritura es por equipo (cada uno en su transaccion y con auditoria); no hay transaccion global. Si uno falla, la propuesta queda `partial` con "Se modificaron A de N; no se modifico X (motivo)": aplicados 49 / fallido 1 confirmado por SQL. Nunca se reporta exito total con fallos.

## Interrupciones
Una propuesta en `executing` con mas de 5 minutos pasa a `failed` con `outcome:unknown` y se muestra como `unconfirmed` ("Sin confirmar"). No se reintenta nunca; confirmar de nuevo da 409. Una reciente sigue `executing`. Estados publicos: pendiente, ejecutando, ejecutada, fallida, parcial, sin confirmar, cancelada.

## Controles probados con SQL
Cancelar sin cambios; confirmacion triple concurrente = 1 efecto (50 cambios, 50 auditorias); revocacion antes de confirmar = 0 cambios; confirmar propuesta ajena = 404; usuario de otra empresa con el ResultSet ajeno = rechazado; ResultSet expirado; 201 equipos = rechazado; exclusion respetada.

## Tokens (4 rondas, proveedor simulado, perfil `standard`)
Seleccion de 3 / 50 / 200 equipos: 15,502 / 15,503 / 15,505 tokens de entrada. La vista previa pesa ~270 bytes sin importar el tamano. Los ids nunca llegan al modelo. El perfil `reduced` (por defecto) rechaza el flujo por limite de entrada: las acciones masivas requieren `MIRAI_CONTEXT_PROFILE=standard`.

## Home en navegador real (pila desechable, Chromium)
`.e2e/mi02d-ui.mjs` (carpeta ignorada por git): escritorio 1440x950 y movil 390x844, sin errores de pagina. Individual: pendiente, Confirmar -> Ejecutado, nota posterior, Cancelar -> Cancelado. Masiva: pendiente, revisar equipos, confirmar (3 filas en mantenimiento). Capturas en `evidence/mi02d-shots/`. La nota posterior a confirmar ("Confirmado: ...") se presenta como mensaje normal de MirAI; no hizo falta cambiar Home.

## Orden de compra
No se incorporo. Las acciones de Compras en MirAI son solicitud, aprobacion y recepcion; `routes/purchases/mirai-actions.js` excluye explicitamente crear ordenes y MCP solo tiene `purchases.documents.import` (importacion financiera). No existe relacion orden-inventario en el modelo: requiere cambio estructural, documentado para MI02-E; no se invento.

## Lecturas habilitadas
Revisadas a fondo: las 7 lecturas de A3 y `fleet_vehicles_page` (proyeccion por lista de campos). Revision estatica de las consultas de flota (`fleet_vehicle_detail`, `fleet_drivers_search`): devuelven campos curados (conductor, licencia, poliza) bajo `fleet.*.read`, sin financiamiento ni company_id. Las 49 clasificadas (45 ejecutables) NO se revisaron una por una a nivel de datos; la autorizacion definitiva sigue en cada servicio.

## Limites y bloqueos del primer piloto
- Proveedor simulado: no hay prueba con modelo real ni adversarial de inyeccion (la proteccion es estructural: nada se ejecuta sin confirmacion humana y la lista es corta).
- El laboratorio PG usa un registro de modulos doble; la autorizacion de ResultSet en navegador si uso el registro real.
- `d-real.mjs` no se volvio a correr tras un ajuste de redaccion del mensaje parcial (solo `node --check`).
- Cancelar no libera el ResultSet congelado hasta que expira (cuenta en la cuota por conversacion).
- Dentro de un modulo el desempate de descubrimiento puede preferir una operacion menos especifica.
- Faltan: prueba en telefono fisico, certificacion con modelo real, activar `standard` y los dos flags por operador.
