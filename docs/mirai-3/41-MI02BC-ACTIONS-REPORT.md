# MI02-B + MI02-C — Acciones empresariales desde Home (informe consolidado)

Referencia: continúa desde `f0fe13619`. Evidencia: `evidence/mi02bc-real.json`. Script: `scripts/mirai-mi02a1/bc-real.mjs` (PostgreSQL real, datos sintéticos, proveedor de IA simulado).

## Veredicto
**MI02-B/C PARCIAL, con las propuestas funcionando de punta a punta en PostgreSQL real.** Escrituras desde Home apagadas por defecto (`MIRAI_UNIVERSAL_WRITES=false`, separado de `MIRAI_UNIVERSAL_READS`).

## Qué se reutilizó (no hay sistema nuevo)
El sistema de propuestas de MirAI ya existía (`mirai-proposal-service.js`, acciones `prepare/execute` por módulo, tabla `mirai_action_proposals`, tarjeta `MiraiProposalCard`, rutas de confirmar/cancelar con sesión del usuario, auditoría). El Home lo tenía bloqueado. Esta entrega solo lo abre con una lista corta:
- `mirai-write-policy.js` (nuevo): lista de acciones verificadas, flag, y guarda de conflicto en las actualizaciones.
- `mirai-home-turn.js`: con el flag encendido ofrece `propose_action`/`cancel_proposal`, y `use_module` devuelve solo las acciones de la lista con esquema compacto. Devuelve `proposalId`.
- `mirai-proposal-service.js`: `allowAction` rechaza desde Home toda acción fuera de la lista.
- Mensaje de Home (`answer.proposalId`, validador) y `HomeMessages.jsx` muestra la tarjeta existente.
- `mirai-capability-runner.js`: proyección de campos para vehículos.

## Qué puede proponer MirAI desde Home (con flag)
`inventory.plan.create` (alta de equipos y catálogos; **no** campos personalizados), `inventory.item.update`, `contacts.contact.create/update`, `projects.task.create/update`. Nada de eliminar, masivo ni configuración. Órdenes de compra: no existe una acción de propuesta de orden de compra en MirAI (solo `purchases.request.create`, no verificada ni habilitada); queda para MI02-D.

## Recorrido y garantías
1. El modelo descubre el módulo (`use_module`), resuelve parámetros y llama `propose_action`. 2. `prepare` valida permisos y valores con la identidad del servidor y **no escribe**. 3. Se guarda la propuesta pendiente (24 h). 4. La persona ve la tarjeta (valores anteriores y nuevos) y confirma o cancela con su sesión: el modelo no tiene herramienta para confirmar. 5. `confirm` reclama la propuesta de forma atómica (`pending→executing`), revalida módulo y permiso, ejecuta el servicio existente, audita y publica una nota. 6. Las actualizaciones guardan `updatedAt` del registro al preparar y se rechazan si cambió (nuevo).

## Evidencia en PostgreSQL real (todo con SQL de comprobación)
Cuatro turnos completos con proveedor simulado y servicios reales, cada uno con la BD sin cambios antes de confirmar y con el estado exacto después:
| Turno | Resultado verificado | Rondas | Tokens de entrada (por ronda) | SQL |
|---|---|---|---|---|
| Crear contacto | contacto en BD, tipo supplier, 1 fila de auditoría | 3 | 1282+2275+2471 | 26 |
| Actualizar equipo | estado, ubicación y notas en BD | 3 | 1283+2724+2975 | 49 |
| Crear tarea | tarea en el proyecto, prioridad HIGH | 3 | 1281+2664+2883 | 31 |
| Crear equipo | serie SN-BC-0001, una sola fila | 3 | 1282+2723+2909 | 35 |

Controles: cancelación sin cambios y confirmación posterior 409; tres confirmaciones concurrentes dan un efecto y dos rechazos; reintento rechazado; revocación entre preparar y confirmar (queda `failed`, sin cambio); confirmar la propuesta de otro usuario/empresa 404, empresa ajena y registro de otra empresa inalcanzables; conflicto por cambio concurrente rechazado sin pisar el cambio ajeno; propuesta vencida rechazada; acciones fuera de lista (eliminar, otras, desconocida) rechazadas desde Home; campo personalizado bloqueado; `companyId`/actor enviados por el modelo no alteran la propuesta (empresa y actor siempre del servidor); sin flag no existe `propose_action`.

## Lecturas (pendientes de A3)
- Proyección: `fleet_vehicles_page` ya no entrega financiamiento, notas ni `company_id` al modelo (lista de campos, no truncado). Auditoría de claves de las siete lecturas reales: ninguna clave sensible. No revisé una por una las 45 lecturas.
- Turno de lectura completo (proveedor simulado): "cuántos switches tengo" 3 rondas, 6 herramientas, 1625+1996+2333 tokens de entrada estimados, 345 ms, 25 SQL; la respuesta coincide con el conteo en BD.
- Agrupación por tipo sobre un ResultSet real: Switch 4 y Laptop 2, igual que SQL (la comprobación busca nombre y cifra en la respuesta, no inspecciona la estructura).

## Qué datos recibe el proveedor
Esquemas compactos de las acciones de la lista, resultados de herramientas (proyectados y acotados) y el texto del usuario. Identidad, empresa y permisos nunca vienen del modelo. La tarjeta se lee en vivo con la sesión de la persona.

## Pruebas
930 pruebas (mcp, chat, result-sets, home-query, home-conversations, ai): 901 pasan, 0 fallan, 29 omitidas (preexistentes más el laboratorio PostgreSQL de A1). Nueva prueba unitaria de la política (3). Lint limpio en los archivos tocados. Laboratorio: contenedor `mi02bc-lab` creado y eliminado (sin imágenes nuevas).

## Bloqueos y límites
- Interfaz de Home no probada en navegador: la tarjeta se montó pero no se vio renderizada, ni en móvil. La nota posterior a confirmar se inserta como mensaje `system` en la conversación Home; si el Home no sabe mostrar mensajes sin `home` en metadatos podría verse mal o no verse. Verificar antes de activar.
- Proveedor simulado: el comportamiento real del modelo (elegir bien la acción, pedir aclaración ante varios registros) no está certificado. La aclaración depende del prompt y de los errores de `prepare` ("hay varios...").
- Instrucciones maliciosas en documentos: protección estructural (nada se ejecuta sin la confirmación de la persona, lista corta, prompt que las trata como datos), sin prueba adversarial con un modelo real.
- Una propuesta en `executing` tras caída del proceso queda atascada (no hay recuperación automática).
- `contacts.contact.update` ignora un `companyId` extra en vez de rechazarlo; no tiene efecto porque la empresa viene del servidor.
- Confirmar tras desactivar el flag sigue funcionando para propuestas ya creadas.

## Para MI02-D1/D2
Orden de compra relacionada con inventarios (no hay acción), campos personalizados y grupo "Necesidades Aeropuerto", operaciones masivas con selección estable de ResultSet.
