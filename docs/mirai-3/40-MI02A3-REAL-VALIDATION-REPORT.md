# MI02-A3 — Validación real con PostgreSQL (informe consolidado)

Referencia: continúa desde `4b6d5d867`. Evidencia: `evidence/mi02a3-real-journeys.json`. Script: `scripts/mirai-mi02a1/a3-real.mjs` (semilla en `pg-seed.mjs`).

## Veredicto
**MI02-A3 PARCIAL.** El laboratorio PostgreSQL se ejecutó de verdad y las lecturas de los seis módulos prioritarios devolvieron datos exactos. Faltan criterios de salida (ver "Pendiente"). Activación para usuarios reales: **sigue apagada** (`MIRAI_UNIVERSAL_READS=false`).

## PostgreSQL real
- Contenedor desechable `mi02a3-lab` (imagen local en caché, sin pull ni build, 127.0.0.1, 1 GiB, logs 10m x3). 339 migraciones aplicadas más `prisma/seed.js`. Eliminado al final.
- Dos empresas, tres usuarios (alice completa, bob solo contactos, carol solo empresa Y), datos sintéticos.
- Debió stubearse `auth`/`realtime`/publicación `supabase_realtime` y un rol (la imagen no es el stack completo): limitación del laboratorio, no del producto.
- Laboratorio de descubrimiento de A1 (`capability-discovery.postgres.test.js`): **pasa**. Membresía, aislamiento A/B, rechazo de ajeno, revocación de permiso de rol y de módulo en la siguiente solicitud. `sqlPerRequest = 11`; un segundo descubrimiento en la misma solicitud suma 0.

## Lecturas reales (ejecutor MI02-A2, servicios reales)
| Recorrido | Capacidad | Resultado verificado contra SQL | ms | SQL | tokens aprox. |
|---|---|---|---|---|---|
| Contar switches | inventory_deep_search | total 3 = conteo en BD (no incluye el de Y) | 429 (frío) | 16 | 189 |
| Vehículos | fleet_vehicles_page | total = conteo en BD | 8 | 2 | 788 |
| Mis tareas | projects_list_tasks `assignee:'yo'` | 2 = tareas asignadas a alice | 20 | 9 | 98 |
| Órdenes de compra | purchases_deep_search | 2, sin la de Y | 26 | 9 | 103 |
| Archivos | files_search | archivos de alice | 29 | 12 | 338 |
| Contactos "Ana" | contacts_search | "Ana Proveedora"; "Ana Ajena" (Y) no aparece | 9 | 4 | 49 |
| Evidencias de equipo | inventory_evidence | 2 fotos | 39 | 19 | 129 |

Todas las consultas capturadas son lecturas: **0 INSERT/UPDATE/DELETE** durante los recorridos (aserción en el script). Latencia con base local, sin red a Supabase.

## Autorización y aislamiento (real)
- carol en Y solo ve datos de Y. alice con `companyId` de Y: "No tienes acceso a esta empresa". bob (solo contactos) no puede ejecutar inventario. `companyId` dentro del input del modelo: rechazado por el esquema estricto.
- Revocación: al borrar el permiso `projects.task.read` del rol, la siguiente solicitud queda denegada. **Dentro del mismo turno** la caché por solicitud (`ctx.capabilityCache`) conserva el permiso: es intencional (vida = un turno) y debe mantenerse así.

## ResultSets y continuidad (real, servicio Home)
- Crear "switches" (término del catálogo): 3, cobertura `complete`, 47 SQL. "Muéstrame más": páginas de 2 y 1. "¿Cuántos son?": total 3, disponibles 3. Otra empresa leyendo el ResultSet: 404. "Agrúpalos" respondió `header/model/response` (la forma agrupada no se inspeccionó por valores).
- Las lecturas por `run_capability` **siguen sin crear ResultSet**: el tope de 6000 caracteres y la paginación del adaptador hacen que un conjunto construido desde ellas sería parcial. La continuidad real viene de `show_query_result` (Home). No se fabricaron ResultSets.
- Registro de módulos usado en esta prueba: doble mínimo (scope admin); la autorización de la conversación sí fue real. La autorización por membresía real está cubierta por el laboratorio de A1 y por los recorridos de arriba.

## Paridad Home / MCP / MirAI
Switches: Home (ResultSet) = 3 y `run_capability` = 3 con el mismo contexto. No se comparó cada capacidad; la matriz de A1 no cambia. Ocho operaciones pendientes siguen excluidas; sin escrituras habilitadas.

## Cambio de código en esta entrega
`mirai-capability-runner.js`: `mcpScopes` ahora lleva el scope `:read` de todos los módulos permitidos (antes solo el del dominio de la capacidad); `inventory_evidence` necesitaba el scope de Archivos. Prueba actualizada.

## Pruebas
670 pruebas (mcp, chat, result-sets, home-query): 641 pasan, 0 fallan, 29 omitidas (las preexistentes más el laboratorio, que se omite sin URL).

## Pendiente (criterios de salida sin evidencia)
1. Conversación completa con proveedor simulado (rondas/tokens de un turno) **no medida**; solo se midió el ejecutor.
2. "Este mes" (`period`) y "mantenimiento pendiente" no se demostraron; solo "mis tareas" y switches.
3. Paridad capacidad por capacidad no verificada; solo switches.
4. Registro de módulos real (no doble) para ResultSets y escenarios de ResultSet expirado/parcial en vivo: cubiertos por MI01-C, no repetidos aquí.
5. `purchases_search_documents` exige configuración de flujo en Compras; `projects_list_projects` no es ejecutable por el runner.
6. Cambio de empresa y la carga de `fleet_vehicles_page` (columnas y datos financieros; se acota con `compactResult`) quedan para revisión.

## Recursos
Contenedor creado y eliminado (`--rm`), sin imágenes nuevas, sin volúmenes huérfanos nuevos. Disco libre inicial y final: C 367G, D 324G.

## MI02-B
No iniciado. Prerrequisitos: cerrar los puntos 1–3 y la autorización de liberación del flag.
