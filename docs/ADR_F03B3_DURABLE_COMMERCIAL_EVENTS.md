# ADR F03-B3: proyección de exportación sobre la bandeja comercial

Fecha: 2026-12-08. Estado: implementada y verificada en laboratorio.

`pos_commerce_inbox` conserva de forma transaccional el sobre, comprobante,
identidades, dependencias, resultado y acuse. Es suficiente como fuente del
snapshot, pero su posición de diario pertenece a cada dispositivo y carece de
origen/generación de autoridad históricos confiables y de cursor global de commit.

Se añade `pos_commerce_event`, una proyección pequeña con referencia única al
registro de bandeja. No duplica los snapshots. Conserva identidad permanente,
cursor, empresa/sucursal, Edge, tipo de origen, generación, referencia de delegación,
hash integral y firma Ed25519 del evento. El evento exportado reconstruye el
snapshot desde la bandeja y verifica su hash. La proyección es inmutable.

Un registro nuevo `APPLIED` y su evento se escriben en la misma transacción que
sus efectos comerciales. Un fallo al escribir el evento revierte venta/devolución,
inventario, comprobante e identidad. Una repetición recupera el evento existente.
No se producen eventos definitivos para rechazos, esperas ni conciliaciones.

El contexto de autoridad procede de la identidad verificada del Edge. Un origen
permanente usa su generación real; un origen delegado requiere verificar localmente
un token firmado contra la confianza central provista por el host, su vigencia,
ámbito y capacidades. La referencia de esa delegación es el SHA-256 del token
real; no se inventa un identificador. Los campos de origen/autoridad enviados por
el cliente se rechazan. La provisión y comunicación de delegaciones siguen fuera
de alcance hasta F03-C.

El cursor se asigna bajo un advisory lock transaccional compartido y se conserva
con el commit. Esto evita perder una transacción lenta cuyo número se hubiera
asignado antes de otra que ya terminó. La lectura usa keyset y un índice por
empresa/sucursal/Edge/cursor; no usa OFFSET. El hash firmado incluye cursor,
identidades comerciales y de operación, terminal, diario, dependencias, folio,
snapshot, origen, generación, delegación, protocolo y estado.

La migración no modifica sobres ni acuses anteriores. Las operaciones aplicadas
sin evento se clasifican como `historicalUnverified`, no exportables hasta una
resolución explícita con evidencia. No se atribuye retroactivamente un Edge ni una
delegación. Una operación histórica repetida sigue sin generar metadatos inventados.

`GET /edge/events` requiere la sesión administrativa local y pagina únicamente
eventos originados por el Edge de esa empresa/sucursal. Un origen recibido de
otra autoridad no tiene productor en F03-B3 y no debe insertarse en esta proyección;
F03-C deberá mantener su procedencia y recorrido sin reexportarlo como origen local.
Las confirmaciones superiores futuras serán registros separados, inmutables,
vinculados a `eventId` y hash, nunca una mutación de la venta o evento original.
Una instalación permanente no se presenta como pendiente de sincronización con
una central inexistente. No se habilita transporte Edge–ERP ni se inicia F03-C.

La proyección es privada del servidor, igual que la bandeja. Una segunda
migración aditiva activa RLS sin políticas públicas y revoca permisos de
`PUBLIC`, `anon` y `authenticated`; la enumeración autorizada sigue pasando
por la API. La verificación instala permisos públicos sintéticos antes de aplicar
la migración y comprueba que efectivamente se retiran.
